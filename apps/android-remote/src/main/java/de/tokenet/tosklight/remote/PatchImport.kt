package de.tokenet.tosklight.remote

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import android.provider.OpenableColumns
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.ensureActive
import kotlin.coroutines.coroutineContext

private const val MAX_SHOW_BYTES = 512L * 1024 * 1024
private const val MAX_PATCH_BYTES = 16 * 1024 * 1024
private const val MAX_ROWS = 50_000

internal class PatchStore(private val context: Context) {
    private val saved = AtomicFile(File(context.noBackupFilesDir, "offline-patch.json"))

    fun load(): Patch? {
        if (!saved.baseFile.exists() && !File(saved.baseFile.path + ".bak").exists()) return null
        return saved.openRead().use {
            require(it.channel.size() <= MAX_PATCH_BYTES)
            Patch.read(JSONObject(it.bufferedReader().readText()))
        }
    }

    fun save(patch: Patch): Patch {
        val bytes = patch.json().toString().toByteArray()
        if (bytes.size > MAX_PATCH_BYTES) throw IOException("Patch too large")
        val output = saved.startWrite()
        try {
            output.write(bytes)
            saved.finishWrite(output)
        } catch (failure: Exception) {
            saved.failWrite(output)
            throw failure
        }
        return patch
    }

    fun remove() {
        saved.delete()
        check(!saved.baseFile.exists())
    }

    /** The picker supplies a stream, not a local file. SQLite only sees a private temporary copy. */
    suspend fun importShow(uri: Uri): Patch {
        val resolver = context.contentResolver
        val title = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0) else null
        } ?: throw IOException("Missing name")
        require(title.endsWith(".show", ignoreCase = true))
        val file = File.createTempFile("patch-", ".show", context.cacheDir)
        try {
            val stream = resolver.openInputStream(uri) ?: throw IOException("Cannot read show")
            stream.use { input ->
                file.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var size = 0L
                    while (true) {
                        coroutineContext.ensureActive()
                        val count = input.read(buffer)
                        if (count < 0) break
                        size += count
                        require(size <= MAX_SHOW_BYTES)
                        output.write(buffer, 0, count)
                    }
                }
            }
            val flags = SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS
            return SQLiteDatabase.openDatabase(file.path, null, flags).use { database ->
                database.execSQL("PRAGMA trusted_schema = OFF")
                readPatch(database, title.dropLast(5))
            }
        } finally {
            SQLiteDatabase.deleteDatabase(file)
        }
    }

    private suspend fun readPatch(db: SQLiteDatabase, title: String): Patch {
        // Support standalone exports only. Never resolve a view or virtual table in a user file.
        val tables = mutableSetOf<String>()
        db.rawQuery("SELECT name, sql FROM sqlite_master WHERE type='table'", null).use { cursor ->
            while (cursor.moveToNext()) {
                if (cursor.getString(1)?.startsWith("CREATE TABLE ", ignoreCase = true) == true)
                    tables += cursor.getString(0)
            }
        }
        require(tables.containsAll(listOf("schema_info", "metadata", "objects")))
        db.rawQuery("SELECT version FROM schema_info LIMIT 2", null).use {
            require(it.moveToFirst() && it.getLong(0) in 1L..14L && !it.moveToNext())
        }
        val showId = db.rawQuery(
            "SELECT value FROM metadata WHERE key='show_id' AND EXISTS (SELECT 1 FROM metadata WHERE key='name')", null
        ).use { require(it.moveToFirst()); it.getString(0) }
        val parser = PatchDecoder { id, revision ->
            require("fixture_profile_revisions" in tables)
            db.rawQuery(
                "SELECT profile_json FROM fixture_profile_revisions WHERE profile_id=? AND revision=?",
                arrayOf(id, revision.toString())
            ).use { require(it.moveToFirst()); JSONObject(it.getString(0)) }
        }
        db.rawQuery("SELECT body_json FROM objects WHERE kind='patched_fixture' ORDER BY id LIMIT 50001", null).use {
            while (it.moveToNext()) {
                coroutineContext.ensureActive()
                parser.accept(JSONObject(it.getString(0)))
            }
        }
        return Patch(showId, title, System.currentTimeMillis(), parser.rows())
    }
}

private data class Definition(val model: String, val mode: String, val splits: Map<Int, Int>)

/** Keep the small mode summaries, not the complete optical and channel definitions. */
internal class PatchDecoder(private val loadProfile: (String, Long) -> JSONObject) {
    private val modes = mutableMapOf<Pair<String, Long>, Map<String, Definition>>()
    private val numbers = mutableSetOf<Long>()
    private val numbered = mutableListOf<PatchRow>()
    private val legacy = mutableListOf<PatchRow>()
    private var position = 0

    fun rows(): List<PatchRow> {
        val rows = if (numbers.isEmpty()) legacy else numbered
        require(rows.isNotEmpty())
        return rows.sortedWith(compareBy(PatchRow::id, PatchRow::instance, PatchRow::split))
    }

    fun accept(record: JSONObject) {
        position++
        require(position <= MAX_ROWS)
        val number = if (record.isNull("fixture_number")) null else record.integer("fixture_number")
        if (number != null) {
            require(number in 1..0xffffffffL && numbers.add(number) && record.isNull("virtual_fixture_number"))
        }
        if (!record.isNull("virtual_fixture_number")) return
        val definition = definition(record) ?: return
        val parentName = record.stringOrEmpty("name")
        val output = if (number == null) legacy else numbered
        val placements = listOf(record) + record.patchObjects("multipatch")
        for ((instance, placement) in placements.withIndex()) {
            val name = placement.stringOrEmpty("name").ifBlank { parentName }
            val patches = placement.patchObjects("split_patches")
            val bindings = if (patches.isEmpty()) {
                mapOf(definition.splits.keys.single() to placement)
            } else {
                patches.associateBy { it.number("split") }.also { require(it.size == patches.size) }
            }
            require(definition.splits.isNotEmpty() && bindings.keys == definition.splits.keys)
            for ((split, footprint) in definition.splits) {
                val binding = bindings.getValue(split)
                require(numbered.size + legacy.size < MAX_ROWS)
                output += PatchRow(number ?: position.toLong(), name, definition.model, definition.mode,
                    instance, split, binding.optionalNumber("universe"), binding.optionalNumber("address"), footprint)
            }
        }
    }

    private fun definition(record: JSONObject): Definition? {
        if (!record.isNull("patch_record_schema")) {
            require(record.number("patch_record_schema") == 1 && record.isNull("definition"))
            val id = uuid(record, "profile_id")
            val revision = record.integer("profile_revision")
            require(revision >= 0)
            val definitions = modes.getOrPut(id to revision) {
                val profile = loadProfile(id, revision)
                require(uuid(profile, "id") == id && profile.integer("revision") == revision)
                if (isDmx(profile)) readModes(profile) else emptyMap()
            }
            if (definitions.isEmpty()) return null
            return definitions.getValue(uuid(record, "mode_id"))
        }
        require(record.isNull("profile_id") && record.isNull("profile_revision") && record.isNull("mode_id"))
        val inline = record.getJSONObject("definition")
        if (!inline.isNull("profile_snapshot")) {
            val profile = inline.getJSONObject("profile_snapshot")
            if (!isDmx(profile)) return null
            if (!inline.isNull("mode_id")) return readModes(profile).getValue(uuid(inline, "mode_id"))
        }
        return Definition(model(inline, "model"), inline.getString("mode"), mapOf(1 to inline.number("footprint")))
    }

    private fun isDmx(profile: JSONObject) = when (profile.stringOrEmpty("patch_policy")) {
        "", "dmx" -> true
        "visual_only", "internal" -> false
        else -> throw IllegalArgumentException("Invalid patch policy")
    }

    private fun readModes(profile: JSONObject): Map<String, Definition> {
        val model = model(profile, "short_name")
        val modes = profile.patchObjects("modes")
        require(modes.isNotEmpty())
        return modes.associate { mode ->
            val blocks = mode.patchObjects("splits")
            val splits = blocks.associate { it.number("number") to it.number("footprint") }
            require(blocks.size == splits.size)
            uuid(mode, "id") to Definition(model, mode.getString("name"), splits)
        }.also { require(it.size == modes.size) }
    }

    private fun model(data: JSONObject, fallback: String): String {
        val name = data.stringOrEmpty("name").ifBlank { data.stringOrEmpty(fallback) }
        return "${data.getString("manufacturer").trim()} ${name.trim()}".trim()
    }

    private fun uuid(data: JSONObject, key: String) = UUID.fromString(data.getString(key)).toString()
}
