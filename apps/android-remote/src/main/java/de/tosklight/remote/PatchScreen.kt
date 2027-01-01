package de.tosklight.remote

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

private enum class Change(val title: String) {
    Load("Load saved patch"), Open("Open .show"), Save("Save offline"), Delete("Remove saved patch")
}

@Composable
internal fun PatchScreen(snapshot: JSONObject?, send: (JSONObject) -> Unit, edits: PatchEdits,
                         move: (AddressChange) -> Unit, startCalculator: Boolean = false) {
    var calculator by rememberSaveable { mutableStateOf(startCalculator) }
    var offset by rememberSaveable { mutableStateOf(false) }
    val context = LocalContext.current.applicationContext
    val store = remember(context) { PatchStore(context) }
    val scope = rememberCoroutineScope()
    var saved by remember { mutableStateOf<Patch?>(null) }
    var useSaved by rememberSaveable { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<Change?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val data = snapshot?.takeUnless { it.optBoolean("locked", true) }?.optJSONArray("patch")
    val live = remember(data, snapshot?.optString("show_id"), snapshot?.optString("show_name")) {
        if (snapshot == null || data == null) null else runCatching { Patch.read(snapshot) }.getOrNull()
    }

    fun perform(change: Change, uri: Uri? = null) {
        if (busy != null) return
        busy = when (change) {
            Change.Open -> "Reading show…"
            Change.Save -> "Saving patch…"
            Change.Delete -> "Removing patch…"
            Change.Load -> "Loading patch…"
        }
        error = null
        scope.launch {
            try {
                saved = withContext(Dispatchers.IO) {
                    when (change) {
                        Change.Load -> store.load()
                        Change.Open -> store.save(store.importShow(requireNotNull(uri)))
                        Change.Save -> store.save(requireNotNull(live).copy(savedAt = System.currentTimeMillis()))
                        Change.Delete -> { store.remove(); null }
                    }
                }
                if (change != Change.Load) useSaved = saved != null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = when (change) {
                    Change.Open -> "Cannot read this patch. Choose a complete exported ToskLight .show up to 512 MB."
                    Change.Delete -> "Could not remove the saved patch. Try again."
                    Change.Load -> "Cannot read the saved patch. Save or open a fresh copy."
                    Change.Save -> "Could not save this patch. Check the phone’s storage and try again."
                }
            } finally { busy = null }
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) perform(Change.Open, uri)
    }
    fun request(change: Change, approved: Boolean = false) {
        if (saved != null && !approved) confirm = change
        else if (change == Change.Open) {
            try { picker.launch(arrayOf("*/*")) }
            catch (_: android.content.ActivityNotFoundException) { error = "No file picker available." }
        } else perform(change)
    }

    LaunchedEffect(store) { perform(Change.Load) }
    LaunchedEffect(live == null) { if (live == null) useSaved = true }
    confirm?.let { change ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(change.title) },
            text = {
                Text(if (change == Change.Delete) "Remove the address list from this phone? The show on the desk stays unchanged."
                    else "A successful save replaces the offline copy of ${saved?.name}.")
            },
            confirmButton = {
                TextButton(onClick = { confirm = null; request(change, true) }) { Text(change.title) }
            },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("Cancel") } }
        )
    }

    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PatchChoice("Patch", "DIP calculator", calculator) { calculator = it }
        if (calculator) {
            Calculator(offset) { offset = it }
            return@Column
        }
        busy?.let {
            LinearProgressIndicator(Modifier.fillMaxWidth())
            Text(it)
            return@Column
        }
        if (error != null || data != null && live == null)
            Text(error ?: "Invalid live patch. Check the patch in Control.", color = MaterialTheme.colorScheme.error)

        val source = if (useSaved && saved != null) saved else live
        if (source == null) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("No saved patch", style = MaterialTheme.typography.titleLarge)
                Text("Open a ToskLight .show file or save a copy from a connected desk. The DIP calculator works without a show.")
                Button(onClick = { request(Change.Open) }) { Text("Open .show file") }
            }
        } else key(source.showId, source.savedAt) {
            PatchBrowser(source, live, snapshot, offset, { offset = it }, send, edits, move) {
                if (live != null && saved != null)
                    PatchChoice("Live desk", "Saved on phone", useSaved) { useSaved = it }
                val isLive = source === live
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(source.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                        val caption = if (isLive) "Live desk · ${source.rows.count { it.showInAddressList }} entries"
                            else "Offline · " + DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(Date(source.savedAt))
                        Text(caption, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    if (!isLive) TextButton(onClick = { request(Change.Delete) }) { Text("Remove") }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { request(Change.Open) }, Modifier.weight(1f)) { Text("Open .show") }
                    if (isLive) Button(onClick = { request(Change.Save) }, Modifier.weight(1f)) { Text("Save offline") }
                }
            }
        }
    }
}

@Composable
internal fun PatchChoice(first: String, second: String, selected: Boolean, change: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        listOf(first, second).forEachIndexed { index, label ->
            val active = selected == (index == 1)
            DeskButton(label, Modifier.weight(1f),
                if (active) colors.primary else colors.surfaceVariant,
                if (active) colors.onPrimary else colors.onSurface) { change(index == 1) }
        }
    }
}

@Composable
private fun ColumnScope.PatchBrowser(
    patch: Patch, live: Patch?, snapshot: JSONObject?, offset: Boolean, setOffset: (Boolean) -> Unit,
    send: (JSONObject) -> Unit, edits: PatchEdits, move: (AddressChange) -> Unit, header: @Composable () -> Unit
) {
    var query by rememberSaveable { mutableStateOf("") }
    var universe by rememberSaveable { mutableStateOf<Int?>(null) }
    var menu by remember { mutableStateOf(false) }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<AddressEdit?>(null) }
    val universes = remember(patch.rows) { patch.rows.mapNotNull { it.universe }.distinct().sorted() }
    val rows = remember(query, universe, patch.rows) {
        val term = query.trim()
        patch.rows.filter { it.showInAddressList && (universe == null || it.universe == universe) && it.matches(term) }
    }
    val focus = LocalFocusManager.current
    val list = rememberLazyListState()
    val colors = MaterialTheme.colorScheme
    editing?.let { edit ->
        val current = patch === live && patch.showId == edit.show && edit.row in patch.rows &&
            edit.revision == AddressEdit.patchRevision(snapshot)
        AddressEditor(edit, current, edits.pending == null, { editing = null }, move)
    }
    fun open(edit: AddressEdit) {
        focus.clearFocus()
        editing = edit
    }
    BackHandler(enabled = selected != null) { selected = null }
    if (selected != null) {
        // A live edit can move this row out of the filtered universe. Keep its DIP and Revert visible.
        val browse = if (rows.any { it.key == selected }) rows else patch.rows.filter { it.key == selected }
        val index = browse.indexOfFirst { it.key == selected }
        TextButton(onClick = { selected = null }) { Text("‹  All addresses") }
        if (index < 0) Text("This fixture is no longer in the patch.")
        else {
            val row = browse[index]
            Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(row.label, color = colors.onSurfaceVariant)
                Text(row.name.ifEmpty { "Fixture ${row.id}" }, style = MaterialTheme.typography.titleLarge)
                Text(listOf(row.model, row.mode).filter(String::isNotBlank).joinToString(" · "), color = colors.onSurfaceVariant)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (row.address != null) {
                        Column(Modifier.weight(1f)) {
                            Text("Universe ${row.universe}", fontWeight = FontWeight.Bold)
                            Text("${row.footprint} ch · DMX ${row.address}–${row.address + row.footprint - 1}", fontSize = 14.sp)
                        }
                    }
                    AddressButton(row, AddressEdit.live(row, patch, live, snapshot), edits, ::open, move,
                        detail = true)
                }
                if (row.address != null) SwitchBank(row.address, offset, setOffset)
            }
            val control = highlightControl(row, patch.showId, live, snapshot)
            val action = control.action
            if (action == null) Text(control.problem.orEmpty(), style = MaterialTheme.typography.bodySmall)
            else {
                val on = !action.getBoolean("active")
                val colors = MaterialTheme.colorScheme
                DeskButton(
                    if (on) "Highlight off" else "Highlight", Modifier.fillMaxWidth(),
                    fill = if (on) colors.primary else colors.surfaceVariant,
                    ink = if (on) colors.onPrimary else colors.onSurface
                ) { send(action) }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { selected = browse[index - 1].key }, modifier = Modifier.weight(1f), enabled = index > 0) { Text("Previous") }
                Text("${index + 1} / ${browse.size}", style = MaterialTheme.typography.bodySmall)
                OutlinedButton(onClick = { selected = browse[index + 1].key }, modifier = Modifier.weight(1f), enabled = index < browse.lastIndex) { Text("Next") }
            }
        }
        return
    }

    // Keep room for matches above the keyboard even on a short phone.
    if (WindowInsets.ime.getBottom(LocalDensity.current) == 0) header()
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = query, onValueChange = { query = it }, modifier = Modifier.weight(1f),
            singleLine = true, placeholder = { Text("Fixture or address") },
            trailingIcon = if (query.isBlank()) null else { { TextButton(onClick = { query = "" }) { Text("Clear") } } }
        )
        Box {
            TextButton(onClick = { menu = true }) { Text(universe?.let { "U $it ▾" } ?: "All ▾") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(text = { Text("All universes") }, onClick = { universe = null; menu = false })
                universes.forEach { number ->
                    DropdownMenuItem(text = { Text("Universe $number") }, onClick = { universe = number; menu = false })
                }
            }
        }
    }
    if (rows.isEmpty()) Text("No matching fixtures", color = colors.onSurfaceVariant)
    LazyColumn(Modifier.weight(1f), state = list, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items(rows, key = { it.key }) { row ->
            Surface(
                onClick = { focus.clearFocus(); selected = row.key },
                color = colors.surfaceVariant, shape = RoundedCornerShape(10.dp)
            ) {
                Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(row.label, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
                        Text(row.name.ifBlank { row.model }, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    AddressButton(row, AddressEdit.live(row, patch, live, snapshot), edits, ::open, move)
                }
            }
        }
    }
}
