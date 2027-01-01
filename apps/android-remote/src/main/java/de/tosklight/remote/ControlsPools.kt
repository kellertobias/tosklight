package de.tosklight.remote

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject

internal data class PoolEntry(
    val number: Long, val name: String, val family: String,
    val color: String = "", val icon: String = "", val members: List<Long>? = null
) {
    fun matches(query: String) =
        query.isBlank() || number.toString().contains(query) || name.contains(query, ignoreCase = true)

    fun selectFixture(selected: Set<Long>): JSONObject =
        JSONObject().put("type", "fixture").put("id", number).put("add", selected.isNotEmpty())
            .apply { if (number in selected) put("remove", true) }

    fun selectGroup(): JSONObject =
        JSONObject().put("type", "group").put("id", number).put("add", false)

    fun recall(): JSONObject = JSONObject().put("type", "preset").put("id", number).put("family", family)
}

internal fun poolEntries(items: JSONArray?): List<PoolEntry> =
    (0 until (items?.length() ?: 0)).mapNotNull { index ->
        val obj = items?.optJSONObject(index) ?: return@mapNotNull null
        val number = obj.optLong("id")
        if (number <= 0L) return@mapNotNull null
        PoolEntry(number, obj.optString("name"), obj.optString("family"),
            obj.optString("color"), obj.optString("icon"),
            obj.optJSONArray("members")?.let { obj.selection("members") })
    }

private data class FixtureData(val type: String, val dmx: String)

private fun fixtureData(patch: JSONArray?): Map<Long, FixtureData> = buildMap {
    if (patch == null) return@buildMap
    for (i in 0 until patch.length()) {
        val row = patch.optJSONObject(i) ?: continue
        if (row.optInt("instance") != 0) continue
        val address = if (row.isNull("universe") || row.isNull("address")) "—"
            else "${row.optInt("universe")}.${row.optInt("address").toString().padStart(3, '0')}"
        putIfAbsent(row.optLong("id"), FixtureData(row.optString("fixture_type"), address))
    }
}

@Composable
private fun Search(query: String, change: (String) -> Unit, close: () -> Unit) {
    val focus = LocalFocusManager.current
    val requester = remember { FocusRequester() }
    Row(verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = query, onValueChange = change, singleLine = true,
            modifier = Modifier.weight(1f).focusRequester(requester),
            shape = RoundedCornerShape(7.dp),
            placeholder = { Text("Number or name", maxLines = 1, overflow = TextOverflow.Ellipsis) },
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
            trailingIcon = {
                IconButton(onClick = { focus.clearFocus() }, modifier = Modifier.semantics {
                    contentDescription = "Close keyboard"
                }) {
                    val tint = MaterialTheme.colorScheme.primary
                    Canvas(Modifier.size(24.dp)) {
                        val unit = size.width / 24
                        drawRoundRect(tint, Offset(unit, unit),
                            androidx.compose.ui.geometry.Size(22 * unit, 14 * unit),
                            androidx.compose.ui.geometry.CornerRadius(2 * unit), style = Stroke(1.6f * unit))
                        for (row in 0..1) for (column in 0..5) {
                            drawCircle(tint, unit, Offset((4.5f + 3 * column) * unit, (5 + 3 * row) * unit))
                        }
                        drawLine(tint, Offset(7 * unit, 11 * unit), Offset(17 * unit, 11 * unit), 2 * unit)
                        drawLine(tint, Offset(8 * unit, 19 * unit), Offset(12 * unit, 22 * unit), 2 * unit)
                        drawLine(tint, Offset(16 * unit, 19 * unit), Offset(12 * unit, 22 * unit), 2 * unit)
                    }
                }
            }
        )
        IconButton(onClick = close, modifier = Modifier.semantics { contentDescription = "Close search" }) {
            Text("×", fontSize = 26.sp)
        }
    }
    LaunchedEffect(Unit) { requester.requestFocus() }
}

@Composable
private fun SearchButton(open: () -> Unit) {
    IconButton(onClick = open, modifier = Modifier.semantics { contentDescription = "Search" }) {
        val tint = MaterialTheme.colorScheme.primary
        Canvas(Modifier.size(24.dp)) {
            drawCircle(tint, size.width * .31f, center * .83f, style = Stroke(2.dp.toPx()))
            drawLine(tint, center * 1.27f, center * 1.85f, 2.dp.toPx())
        }
    }
}

@Composable
private fun PresetTile(entry: PoolEntry, tap: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth().aspectRatio(1f),
        shape = RoundedCornerShape(7.dp),
        color = colors.surface,
        border = BorderStroke(1.dp, Color(0xFF53616D)),
        onClick = tap
    ) {
        Box(Modifier.padding(7.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(entry.name.ifBlank { "Untitled" }, Modifier.weight(1f), maxLines = 4,
                    lineHeight = 16.sp, fontWeight = FontWeight.Bold, fontSize = 14.sp,
                    overflow = TextOverflow.Ellipsis)
                Text(entry.number.toString(), color = colors.onSurfaceVariant, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun FixtureRow(id: String, name: String, type: String, dmx: String,
                       modifier: Modifier, header: Boolean = false) {
    Row(modifier.fillMaxWidth().heightIn(min = if (header) 32.dp else 48.dp)
        .padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        for ((index, field) in listOf(id, name, type, dmx).withIndex()) {
            val weight = when (index) { 0 -> .7f; 1 -> 1.8f; 2 -> 1.6f; else -> 1f }
            Text(field, modifier = Modifier.weight(weight), maxLines = if (header || index == 0) 1 else 2,
                fontSize = if (header) 12.sp else 13.sp, lineHeight = 15.sp,
                fontWeight = if (header || index == 0) FontWeight.Bold else FontWeight.Medium,
                color = when {
                    header -> MaterialTheme.colorScheme.onSurfaceVariant
                    index == 0 -> MaterialTheme.colorScheme.primary
                    else -> MaterialTheme.colorScheme.onSurface
                }, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun FixtureTable(rows: List<PoolEntry>, selected: Set<Long>, patch: JSONArray?, select: (PoolEntry) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val details = remember(patch) { fixtureData(patch) }
    Column {
        FixtureRow("ID", "Name", "Type", "DMX", Modifier.background(colors.surfaceVariant), header = true)
        LazyColumn(contentPadding = PaddingValues(bottom = 78.dp)) {
            items(rows, key = { it.number }) { row ->
                val data = details[row.number]
                val picked = row.number in selected
                FixtureRow(row.number.toString(), row.name, data?.type.orEmpty(), data?.dmx ?: "—",
                    Modifier.background(if (picked) Color(0xFF104952) else colors.surface)
                        .semantics { this.selected = picked }.clickable { select(row) })
                HorizontalDivider(color = colors.outline)
            }
        }
    }
}

@Composable
private fun PresetGrid(rows: List<PoolEntry>, select: (PoolEntry) -> Unit) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(3), contentPadding = PaddingValues(bottom = 78.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        for ((category, group) in rows.groupBy { it.family }.toSortedMap()) {
            if (category.isNotEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
                Text(category.uppercase(), Modifier.padding(top = 8.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelMedium)
            }
            items(group, key = { "${it.family}-${it.number}" }) { item ->
                PresetTile(item) { select(item) }
            }
        }
    }
}

@Composable
private fun PresetsButton(enabled: Boolean, modifier: Modifier, open: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(
        onClick = open, enabled = enabled, shape = CircleShape,
        modifier = modifier.size(60.dp).semantics {
            contentDescription = if (enabled) "Presets" else "Select a fixture to use presets"
        },
        color = if (enabled) colors.primary else colors.surfaceVariant,
        border = BorderStroke(1.dp, if (enabled) colors.primary else colors.outline),
        shadowElevation = 6.dp
    ) {
        Box(contentAlignment = Alignment.Center) {
            Canvas(Modifier.size(25.dp)) {
                val side = size.width * .42f
                for (i in 0..1) for (j in 0..1) {
                    drawRoundRect(if (enabled) colors.onPrimary else colors.onSurfaceVariant,
                        Offset(i * size.width * .58f, j * size.height * .58f),
                        androidx.compose.ui.geometry.Size(side, side), androidx.compose.ui.geometry.CornerRadius(2.dp.toPx()))
                }
            }
        }
    }
}

@Composable
fun SelectScreen(snapshot: JSONObject, send: (JSONObject) -> Unit) {
    var groups by remember { mutableStateOf(false) }
    var presets by remember { mutableStateOf(false) }
    val fixtures = snapshot.optJSONArray("fixtures")
    val groupItems = snapshot.optJSONArray("groups")
    val selected = snapshot.selection().toSet()
    LaunchedEffect(selected.isEmpty()) {
        if (selected.isEmpty()) presets = false
    }
    val focus = LocalFocusManager.current
    val colors = MaterialTheme.colorScheme
    val pool = when {
        presets -> snapshot.optJSONArray("presets")
        groups -> groupItems
        else -> fixtures
    }
    val entries = remember(pool) { poolEntries(pool) }
    val families = remember(entries) { entries.map { it.family }.distinct().sorted() }
    var family by remember(families) { mutableStateOf("") }
    var search by remember(groups) { mutableStateOf<String?>(null) }
    var presetSearch by remember(presets) { mutableStateOf<String?>(null) }
    val query = if (presets) presetSearch else search
    fun setSearch(value: String?) {
        if (presets) presetSearch = value else search = value
        if (value == null) focus.clearFocus()
    }
    val visible = remember(entries, family, query) {
        entries.filter { (family.isEmpty() || it.family == family) && it.matches(query.orEmpty().trim()) }
    }
    BackHandler(enabled = presets || query != null) {
        if (query != null) setSearch(null) else presets = false
    }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        SelectionLine(snapshot, send)
        if (query != null) {
            Search(query, { setSearch(it) }, { setSearch(null) })
        } else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (presets) {
                TextButton(onClick = { presets = false }) { Text("‹ Back") }
                Text("Presets", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            } else {
                for (showGroups in listOf(false, true)) {
                    val current = groups == showGroups
                    DeskButton(
                        if (showGroups) "Groups" else "Fixtures",
                        Modifier.weight(1f).semantics { this.selected = current },
                        fill = if (current) colors.primary else colors.surface,
                        ink = if (current) colors.onPrimary else colors.onSurface
                    ) { groups = showGroups }
                }
            }
            SearchButton { setSearch("") }
        }
        if (presets) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (category in listOf("") + families) {
                    val current = category == family
                    DeskButton(
                        category.ifEmpty { "All" }.replaceFirstChar { it.uppercase() },
                        Modifier.widthIn(min = 70.dp).semantics { this.selected = current },
                        fill = if (current) colors.primary else colors.surface,
                        ink = if (current) colors.onPrimary else colors.onSurface
                    ) { family = category }
                }
            }
        }
        Box(Modifier.fillMaxSize()) {
            key(groups, presets, family, query) {
                when {
                    visible.isEmpty() && (presets || !groups || !query.isNullOrBlank()) ->
                        Text("No matches", Modifier.align(Alignment.Center))
                    presets -> PresetGrid(visible) { entry ->
                        focus.clearFocus()
                        if (selected.isNotEmpty()) send(entry.recall())
                    }
                    groups -> GroupGrid(visible, !query.isNullOrBlank(),
                        snapshot.selection("selected_groups").toSet(), selected) { entry ->
                        focus.clearFocus()
                        send(entry.selectGroup())
                    }
                    else -> FixtureTable(visible, selected, snapshot.optJSONArray("patch")) { entry ->
                        focus.clearFocus()
                        send(entry.selectFixture(selected))
                    }
                }
            }
            if (!presets) PresetsButton(selected.isNotEmpty(),
                Modifier.align(Alignment.BottomEnd).padding(10.dp)) {
                focus.clearFocus()
                presets = true
            }
        }
    }
}
