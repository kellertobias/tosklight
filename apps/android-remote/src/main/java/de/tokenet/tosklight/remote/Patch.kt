package de.tokenet.tosklight.remote

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Physical copies and their splits share a fixture number, but not a DMX address. */
internal data class PatchRow(
    val id: Long, val name: String, val model: String, val mode: String,
    val instance: Int, val split: Int, val universe: Int?, val address: Int?, val footprint: Int
) {
    init {
        require(id in 1..0xffffffffL && instance >= 0 && split in 1..65535 && footprint in 1..512)
        require((address == null && universe == null) ||
            (universe != null && universe in 0..65535 && address != null && address in 1..513 - footprint))
    }

    val showInAddressList get() = instance == 0 || address != null
    val key get() = "$id-$instance-$split"
    val location get() = if (address == null) "Unpatched" else "$universe.${address.toString().padStart(3, '0')}"
    val label get() = "Fixture $id" + (if (instance > 0) " · Copy $instance" else "") + " · Split $split"

    fun matches(term: String): Boolean = term.isBlank() || (address != null && term == "$universe.$address") ||
        listOf(label, name, model, mode, location).any { it.contains(term, ignoreCase = true) }

    fun json() = JSONObject()
        .put("id", id).put("name", name).put("fixture_type", model).put("mode", mode)
        .put("instance", instance).put("split", split).put("footprint", footprint)
        .put("universe", universe ?: JSONObject.NULL).put("address", address ?: JSONObject.NULL)

    companion object {
        fun read(row: JSONObject) = PatchRow(
            row.integer("id"), row.getString("name"), row.getString("fixture_type"), row.getString("mode"),
            row.number("instance"), row.number("split"), row.optionalNumber("universe"),
            row.optionalNumber("address"), row.number("footprint")
        )
    }
}

internal fun JSONObject.integer(key: String) = when (val value = get(key)) {
    is Long -> value
    is Int -> value.toLong()
    else -> throw IllegalArgumentException("Invalid patch number")
}
internal fun JSONObject.number(key: String): Int = Math.toIntExact(integer(key))
internal fun JSONObject.optionalNumber(key: String): Int? = if (isNull(key)) null else number(key)
internal fun JSONObject.stringOrEmpty(key: String) = if (isNull(key)) "" else getString(key)
internal fun JSONObject.patchObjects(key: String): List<JSONObject> {
    if (isNull(key)) return emptyList()
    val values = getJSONArray(key)
    require(values.length() <= 50_000)
    return List(values.length()) { values.getJSONObject(it) }
}

internal data class Patch(val showId: String, val name: String, val savedAt: Long, val rows: List<PatchRow>) {
    init {
        require(UUID.fromString(showId).toString().equals(showId, ignoreCase = true))
        require(rows.size <= 50_000 && rows.mapTo(HashSet()) { it.key }.size == rows.size)
    }

    fun json() = JSONObject().put("show_id", showId).put("show_name", name)
        .put("saved_at", savedAt).put("patch", JSONArray().also { output ->
            rows.forEach { output.put(it.json()) }
        })

    companion object {
        fun read(data: JSONObject): Patch {
            require(!data.isNull("patch"))
            return Patch(data.getString("show_id"), data.getString("show_name"),
                data.optLong("saved_at", 0), data.patchObjects("patch").map(PatchRow::read))
        }
    }
}

internal data class HighlightControl(val problem: String? = null, val action: JSONObject? = null)

internal fun highlightControl(row: PatchRow, showId: String, live: Patch?, snapshot: JSONObject?): HighlightControl {
    if (snapshot == null) return HighlightControl("Connect to the desk to highlight.")
    if (snapshot.optBoolean("locked", true)) return HighlightControl("Desk locked.")
    val highlight = snapshot.optJSONObject("address_highlight")
        ?: return HighlightControl("Update Control to highlight from the patch.")
    if (live == null || !live.showId.equals(showId, true) || live.showId != snapshot.optString("show_id") ||
        row !in live.rows) return HighlightControl("Open the live patch to verify this address.")
    val activate = highlight.optLong("fixture", -1L) != row.id
    if (activate && row.address == null) return HighlightControl("No DMX address to highlight.")
    if (activate && (highlight.optBoolean("suppressed", true) || snapshot.optBoolean("preload")))
        return HighlightControl("Leave Blind or Preview to highlight.")
    return HighlightControl(action = JSONObject().put("type", "address_highlight")
        .put("show_id", live.showId).put("row", row.json()).put("active", activate))
}

/** Nine binary address switches. The function of a tenth switch depends on the fixture. */
internal fun dipSwitches(address: Int, offset: Boolean): List<Int>? {
    if (address !in 1..512 || (address == 512 && !offset)) return null
    val value = if (offset) address - 1 else address
    return (1..9).filter { value and (1 shl (it - 1)) != 0 }
}
