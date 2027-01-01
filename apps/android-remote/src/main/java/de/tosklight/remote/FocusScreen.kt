package de.tosklight.remote

import android.os.SystemClock
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONObject
import kotlin.math.*

internal fun changeValue(attribute: String, amount: Double, relative: Boolean) =
    JSONObject().put("type", "value").put("attribute", attribute)
        .put("value", amount).put("relative", relative)

/** PositionDialog uses independent squared axes after the shared circular travel limit. */
internal fun aimChanges(x: Float, y: Float, elapsedMs: Long, fine: Boolean): List<JSONObject> {
    val radius = hypot(x, y).coerceAtLeast(1f)
    val seconds = elapsedMs.coerceIn(0, 50) / 1000.0 * if (fine) 0.1 else 1.0
    fun axis(v: Float): Double {
        val normalized = v / radius
        val speed = ((abs(normalized) - .08) / .92).coerceAtLeast(0.0)
        return sign(normalized) * speed * speed * seconds
    }
    val pan = axis(x) * 120
    val tilt = axis(-y) * 90
    return buildList {
        if (abs(pan) >= 0.001) add(changeValue("pan", pan, true))
        if (abs(tilt) >= 0.001) add(changeValue("tilt", tilt, true))
    }
}

internal fun JSONObject.readout(attribute: String): Double? = optDouble(attribute).takeIf { it.isFinite() }
internal fun displayValue(value: Double?, unit: String) = value?.let { "%.1f".format(it) + unit } ?: "Mixed"

internal fun levelAttributes(values: JSONObject) = listOf("dimmer", "fog", "fan").filter(values::has)

@Composable
fun FocusScreen(snapshot: JSONObject, send: (JSONObject) -> Unit) {
    val selected = snapshot.selection()
    val values = snapshot.optJSONObject("values") ?: JSONObject()
    val ranges = snapshot.optJSONObject("ranges")
    val aim = values.has("pan") || values.has("tilt")
    val beam = values.has("zoom") || values.has("focus")
    val levels = levelAttributes(values)
    val color = values.hasColor()
    val diagram = aim || beam
    var fine by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        StepFixtures(snapshot, send)
        SelectionLine(snapshot, send)
        if (selected.isEmpty() || !(diagram || color || levels.isNotEmpty())) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(if (selected.isEmpty()) "Choose fixtures or a group in Select."
                     else "No adjustable attributes for this selection.", color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else key(selected, snapshot.optBoolean("preload")) {
            if (diagram) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (values.has("pan")) Text("Pan " + displayValue(values.readout("pan"), "°"), fontSize = 14.sp)
                    if (values.has("tilt")) Text("Tilt " + displayValue(values.readout("tilt"), "°"), fontSize = 14.sp)
                    Spacer(Modifier.weight(1f))
                    FilterChip(selected = fine, onClick = { fine = !fine }, label = { Text("Fine ×0.1") })
                }
            }
            Row(Modifier.fillMaxWidth().weight(if (aim && beam) 1.25f else 1f),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) {
                if (aim) {
                    Box(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.Center) {
                        key(values.has("pan"), values.has("tilt")) {
                            AimPad(fine) { action ->
                                if (values.has(action.getString("attribute"))) send(action)
                            }
                        }
                    }
                } else if (beam) {
                    BeamDiagram(Modifier.weight(1f).fillMaxHeight(), values, ranges, fine, send)
                }
                if (diagram) {
                    if (color || "dimmer" in levels) Column(
                        Modifier.width(80.dp).fillMaxHeight(),
                        verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically)
                    ) {
                        if (color) ColorButton(values, Modifier.fillMaxWidth(), send)
                        if ("dimmer" in levels) LevelFader("dimmer", values, Modifier.fillMaxWidth().weight(1f), send)
                    }
                } else {
                    if (color) {
                        Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            ColorButton(values, Modifier.fillMaxWidth(), send)
                            InlineColor(values, send)
                        }
                    }
                    for (attribute in levels) key(attribute) {
                        if (!color || attribute == "dimmer") {
                            val width = if (color) Modifier.width(80.dp) else Modifier.weight(1f, fill = false).width(120.dp)
                            LevelFader(attribute, values, width.fillMaxHeight(), send)
                        }
                    }
                }
            }
            if (aim && beam) {
                BeamDiagram(Modifier.fillMaxWidth().weight(1f).padding(top = 8.dp), values, ranges, fine, send)
            }
            if (diagram || color) for (attribute in levels.filterNot { it == "dimmer" }) key(attribute) {
                Spacer(Modifier.height(8.dp))
                LevelFader(attribute, values, Modifier.fillMaxWidth().height(48.dp), send, vertical = false)
            }
        }
    }
}

@Composable
private fun LevelFader(attribute: String, values: JSONObject, modifier: Modifier,
                       send: (JSONObject) -> Unit, vertical: Boolean = true) {
    DeskFader(attribute.replaceFirstChar { it.uppercase() }, values.readout(attribute)?.div(100)?.toFloat(),
        modifier, vertical = vertical) {
        send(changeValue(attribute, 100.0 * it, false))
    }
}

@Composable
private fun AimPad(fine: Boolean, send: (JSONObject) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val currentSend by rememberUpdatedState(send)
    val precision by rememberUpdatedState(fine)
    var held by remember { mutableStateOf<Offset?>(null) }
    val engaged = held != null
    // Do not restart the clock for each pointer move or for a desk readout.
    LaunchedEffect(engaged) {
        if (!engaged) return@LaunchedEffect
        var last = SystemClock.uptimeMillis()
        while (true) {
            delay(50)
            val direction = held ?: break
            val now = SystemClock.uptimeMillis()
            aimChanges(direction.x, direction.y, now - last, precision).forEach(currentSend)
            last = now
        }
    }
    val shape = RoundedCornerShape(6.dp)
    Box(
        Modifier.aspectRatio(1f).background(Color(0xFF0B1921), shape)
            .border(1.dp, if (engaged) colors.primary else Color(0xFF3B596A), shape)
            .semantics { contentDescription = "Hold away from center to aim. Release to stop." }
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    val center = Offset(size.width / 2f, size.height / 2f)
                    val scale = (center.x - 26.dp.toPx()).coerceAtLeast(1f)
                    fun direction(point: Offset): Offset {
                        val v = (point - center) / scale
                        val limited = Offset(v.x.coerceIn(-1f, 1f), v.y.coerceIn(-1f, 1f))
                        return limited / limited.getDistance().coerceAtLeast(1f)
                    }
                    down.consume()
                    held = direction(down.position)
                    try {
                        while (true) {
                            val point = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                            if (!point.pressed || point.isConsumed) break
                            point.consume()
                            held = direction(point.position)
                        }
                    } finally {
                        held = null
                    }
                }
            }
    ) {
        Canvas(Modifier.matchParentSize()) {
            drawLine(Color(0xFF29414F), Offset(0f, center.y), Offset(size.width, center.y), 1.dp.toPx())
            drawLine(Color(0xFF29414F), Offset(center.x, 0f), Offset(center.x, size.height), 1.dp.toPx())
            drawCircle(Color(0xFF375463), size.width * .42f, style = Stroke(1.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))))
            drawCircle(Color(0xFF597A8B), 22.dp.toPx(), style = Stroke(1.dp.toPx()))
            val vector = held?.takeIf { abs(it.x) > .08f || abs(it.y) > .08f } ?: Offset.Zero
            val marker = center + vector * (size.width * .42f)
            drawCircle(colors.primary, 11.dp.toPx(), marker)
            drawCircle(Color(0xFFC8FAFF), 11.dp.toPx(), marker, style = Stroke(2.dp.toPx()))
        }
        Text("Aim", modifier = Modifier.padding(10.dp), fontSize = 12.sp, color = colors.onSurfaceVariant)
    }
}
