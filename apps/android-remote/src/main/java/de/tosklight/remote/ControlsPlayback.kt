package de.tosklight.remote

import android.os.SystemClock
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.roundToInt

internal const val SAMPLE_MS = 34L

internal data class PlaybackKey(
    val number: Int, val label: String, val momentary: Boolean, val legacy: String? = null
)

internal data class PlaybackLevel(val number: Int, val label: String, val value: Float)

internal data class PlaybackItem(
    val page: Int, val slot: Int, val name: String, val active: Boolean,
    val buttons: List<PlaybackKey>, val faders: List<PlaybackLevel>
) {
    private fun frame(type: String) = JSONObject().put("type", type).put("page", page).put("slot", slot)

    fun button(key: PlaybackKey, pressed: Boolean): JSONObject =
        if (key.legacy != null) frame("playback").put("action", key.legacy)
        else frame("playback_button").put("number", key.number).put("pressed", pressed)

    fun fader(level: PlaybackLevel, value: Float): JSONObject =
        frame("playback_fader").put("number", level.number).put("value", value.coerceIn(0f, 1f).toDouble())
}

private fun buttons(item: JSONObject): List<PlaybackKey> {
    val configured = item.optJSONArray("buttons")
    if (configured != null) return (0 until configured.length()).mapNotNull { i ->
        val button = configured.optJSONObject(i) ?: return@mapNotNull null
        PlaybackKey(button.optInt("number"), button.optString("label"), button.optBoolean("momentary"))
    }
    val legacy = item.optJSONArray("actions") ?: return emptyList()
    return listOf("off", "go", "on").filter { action ->
        (0 until legacy.length()).any { legacy.optString(it) == action }
    }.map { PlaybackKey(0, it.uppercase(), false, it) }
}

internal fun playbacks(raw: JSONArray?): List<PlaybackItem> =
    (0 until (raw?.length() ?: 0)).mapNotNull { index ->
        val item = raw?.optJSONObject(index) ?: return@mapNotNull null
        val keys = buttons(item)
        val levels = item.optJSONArray("faders")
        val faders = (0 until (levels?.length() ?: 0)).mapNotNull level@{ i ->
            val control = levels?.optJSONObject(i) ?: return@level null
            val value = control.optDouble("value").toFloat()
            if (!value.isFinite()) return@level null
            PlaybackLevel(control.optInt("number"), control.optString("label"), value.coerceIn(0f, 1f))
        }
        if (keys.isEmpty() && faders.isEmpty()) return@mapNotNull null
        PlaybackItem(item.optInt("page"), item.optInt("slot"), item.optString("name"),
            item.optBoolean("active"), keys, faders)
    }

@Composable
fun PlaybackScreen(snapshot: JSONObject, send: (JSONObject) -> Unit) {
    val raw = snapshot.optJSONArray("playbacks")
    val pages = remember(raw) { playbacks(raw).groupBy { it.page }.toSortedMap() }
    var requestedPage by remember { mutableStateOf<Int?>(null) }
    val page = requestedPage?.takeIf { it in pages } ?: pages.keys.firstOrNull()
    var menu by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 54.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Playbacks", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
            if (page != null) {
                Box {
                    TextButton(onClick = { menu = true }) { Text("Page $page  ▾") }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        for (number in pages.keys) {
                            DropdownMenuItem(text = { Text("Page $number") }, onClick = {
                                menu = false
                                requestedPage = number
                            })
                        }
                    }
                }
            }
        }
        if (page == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("No assigned playbacks", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else key(page) {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(bottom = 12.dp)) {
                items(pages[page].orEmpty(), key = { it.slot }) { item ->
                    PlaybackRow(item, send)
                }
            }
        }
    }
}

@Composable
private fun PlaybackRow(item: PlaybackItem, send: (JSONObject) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val address = "PB ${item.page}.${item.slot}"
    val both = item.buttons.isNotEmpty() && item.faders.isNotEmpty()
    var levels by remember(item.name, both) { mutableStateOf(false) }
    val showFaders = levels || item.buttons.isEmpty()
    Surface(shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, if (item.active) colors.secondary else colors.outline)) {
        Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth().heightIn(min = 30.dp), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(if (item.active) "●  $address" else "○  $address", fontSize = 13.sp,
                    color = if (item.active) colors.secondary else colors.onSurfaceVariant)
                Text(item.name.ifBlank { "Untitled" }, Modifier.weight(1f), maxLines = 2, textAlign = TextAlign.End,
                    fontWeight = FontWeight.SemiBold, overflow = TextOverflow.Ellipsis)
                if (both) TextButton(onClick = { levels = !levels }) {
                    Text(if (levels) "Buttons" else "Faders")
                }
            }
            if (showFaders) {
                for (level in item.faders) key(level.number, level.label) {
                    DeskFader(level.label, level.value, Modifier.fillMaxWidth().height(54.dp)) {
                        send(item.fader(level, it))
                    }
                }
            } else for (row in item.buttons.chunked(3)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (button in row) key(button) {
                        val highlight = button.label.uppercase() in listOf("GO", "GO +", "ON")
                        val description = "${button.label} ${item.name}, $address"
                        if (button.momentary) {
                            HeldButton(button.label, description, Modifier.weight(1f)) {
                                send(item.button(button, it))
                            }
                        } else DeskButton(
                            button.label, Modifier.weight(1f),
                            fill = if (highlight) colors.primary else colors.surfaceVariant,
                            ink = if (highlight) colors.onPrimary else colors.onSurface,
                            description = description
                        ) { send(item.button(button, true)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun HeldButton(label: String, description: String, modifier: Modifier, press: (Boolean) -> Unit) {
    var pressed by remember { mutableStateOf(false) }
    val deliver by rememberUpdatedState(press)
    val colors = MaterialTheme.colorScheme
    Box(
        modifier.height(48.dp)
            .background(if (pressed) Color(0xFFFFB30F) else colors.surfaceVariant, RoundedCornerShape(7.dp))
            .semantics {
                contentDescription = description
                role = Role.Button
                onClick {
                    if (!pressed) {
                        deliver(true)
                        deliver(false)
                    }
                    true
                }
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown().consume()
                    // Deliver the matching up on cancellation too, including a page or mode change.
                    val release = deliver
                    pressed = true
                    release(true)
                    try {
                        waitForUpOrCancellation()?.consume()
                    } finally {
                        release(false)
                        pressed = false
                    }
                }
            },
        contentAlignment = Alignment.Center
    ) {
        Text(label, color = if (pressed) Color.Black else colors.onSurface,
            fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Filled touch fader shared by Focus's vertical Dimmer and horizontal playback levels. */
@Composable
internal fun DeskFader(
    label: String, value: Float?, modifier: Modifier, vertical: Boolean = false,
    format: (Float) -> String = { "${(it * 100).roundToInt()}%" }, change: (Float) -> Unit
) {
    val deliver by rememberUpdatedState(change)
    var draft by remember { mutableStateOf<Float?>(null) }
    val level = draft ?: value
    val colors = MaterialTheme.colorScheme
    val gradient = listOf(Color(0xFF103039), Color(0xFF176777))
    Surface(
        modifier.semantics {
            contentDescription = label
            progressBarRangeInfo = ProgressBarRangeInfo(level ?: 0f, 0f..1f)
            if (level == null) stateDescription = "Mixed"
            setProgress { requested ->
                deliver(requested.coerceIn(0f, 1f))
                true
            }
        }.pointerInput(vertical) {
            awaitEachGesture {
                val down = awaitFirstDown()
                val slop = viewConfiguration.touchSlop
                var lastSent = 0L
                var sent: Float? = null
                var tracking = vertical
                if (vertical) {
                    down.consume()
                    val sample = (1f - down.position.y / size.height.coerceAtLeast(1)).coerceIn(0f, 1f)
                    draft = sample
                    deliver(sample)
                    sent = sample
                    lastSent = SystemClock.uptimeMillis()
                }
                try {
                    do {
                        val point = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                        if (point.isConsumed) break
                        val delta = point.position - down.position
                        if (!tracking && abs(delta.y) > slop && abs(delta.y) > abs(delta.x)) break
                        if (!tracking && point.pressed && abs(delta.x) < slop) continue
                        tracking = true
                        point.consume()
                        val levelAtTouch = if (vertical) 1f - point.position.y / size.height.coerceAtLeast(1)
                            else point.position.x / size.width.coerceAtLeast(1)
                        val sample = levelAtTouch.coerceIn(0f, 1f)
                        draft = sample
                        val now = SystemClock.uptimeMillis()
                        if (sample != sent && (!point.pressed || now - lastSent >= SAMPLE_MS)) {
                            deliver(sample)
                            sent = sample
                            lastSent = now
                        }
                    } while (point.pressed)
                } finally {
                    draft = null
                }
            }
        },
        color = colors.surfaceVariant, shape = RoundedCornerShape(7.dp), border = BorderStroke(1.dp, colors.outline)
    ) {
        Box(Modifier.padding(6.dp)) {
            val fraction = level?.coerceIn(0f, 1f) ?: 0f
            val fill = if (vertical) Modifier.fillMaxWidth().fillMaxHeight(fraction) else
                Modifier.fillMaxHeight().fillMaxWidth(fraction)
            Box(fill.align(Alignment.BottomStart).background(
                if (vertical) Brush.verticalGradient(gradient) else Brush.horizontalGradient(gradient),
                RoundedCornerShape(4.dp)))
            Text(label, Modifier.align(if (vertical) Alignment.TopStart else Alignment.CenterStart)
                .padding(end = if (vertical) 0.dp else 70.dp).padding(4.dp),
                color = Color(0xFFE0EDF2), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(level?.let(format) ?: "Mixed",
                Modifier.align(if (vertical) Alignment.BottomStart else Alignment.CenterEnd).padding(4.dp),
                fontSize = if (level == null) 15.sp else 19.sp, color = Color.White, fontWeight = FontWeight.Bold)
        }
    }
}
