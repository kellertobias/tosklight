package de.tokenet.tosklight.remote

import android.os.SystemClock
import androidx.compose.foundation.Canvas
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
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject
import kotlin.math.*

private val beamColor = Color(0xFF59D7FB)
private val planeColor = Color(0xFFFFBE61)

private fun limits(ranges: JSONObject?, name: String, fallback: Double): ClosedFloatingPointRange<Double> {
    val range = ranges?.optJSONArray(name)
    val min = range?.optDouble(0) ?: Double.NaN
    val max = range?.optDouble(1) ?: Double.NaN
    return if (min.isFinite() && max.isFinite() && min < max) min..max else 0.0..fallback
}

/** Desktop FocusZoomDialog geometry. Lock this to the first touch for the entire drag. */
internal class Beam(
    width: Float, height: Float, density: Float,
    val zoom: Double?, val focus: Double?,
    val zoomRange: ClosedFloatingPointRange<Double>,
    val focusRange: ClosedFloatingPointRange<Double>
) {
    val left = min(32f * density, width * .16f)
    val right = width - left
    val center = height / 2f
    private val length = (right - left).coerceAtLeast(1f)
    private val maxOpening = max(8f * density, center - 28f * density)
    private fun tangent(angle: Double) = tan(Math.toRadians(angle.coerceIn(0.0, 170.0) / 2))
    private val maxSlope = tangent(zoomRange.endInclusive).coerceAtLeast(1e-6)
    private val focusSpan = focusRange.endInclusive - focusRange.start
    private val initialFocus = focus?.coerceIn(focusRange) ?: (focusRange.start + focusSpan / 2)
    private val fraction = ((initialFocus - focusRange.start) / focusSpan).toFloat()
    private val initialZoom = zoom?.coerceIn(zoomRange) ?: (zoomRange.start + zoomRange.endInclusive) / 2
    val opening = (maxOpening * tangent(initialZoom) / maxSlope).toFloat()
    val handle = max(opening, min(44f * density, center * .72f))
    val plane = left + fraction * length
    val planeHeight = max(opening * fraction, 10f * density)
    private val target = 22f * density

    fun hit(x: Float, y: Float, hasZoom: Boolean, hasFocus: Boolean): String? {
        val distance = abs(y - center)
        val edge = opening * ((x - left) / length).coerceIn(.2f, 1f)
        if (hasZoom && abs(x - right) <= target && abs(distance - handle) < target && distance > target)
            return "zoom"
        if (hasFocus && abs(x - plane) <= target && distance <= max(planeHeight, target)) return "focus"
        if (hasZoom && x >= left && x <= right + target && abs(distance - edge) <= target) return "zoom"
        if (hasFocus && abs(x - plane) <= target) return "focus"
        return null
    }

    fun dragFocus(delta: Float) = (initialFocus + delta / length * focusSpan).coerceIn(focusRange)
    fun dragZoom(x: Float, y: Float, delta: Float): Double {
        val fraction = if (abs(x - right) <= target) 1f else ((x - left) / length).coerceIn(.2f, 1f)
        val spread = max(0f, opening + (if (y < center) -delta else delta) / fraction)
        return (2 * Math.toDegrees(atan(spread / maxOpening * maxSlope))).coerceIn(zoomRange)
    }
}

@Composable
internal fun BeamDiagram(
    modifier: Modifier, values: JSONObject, ranges: JSONObject?, fine: Boolean, send: (JSONObject) -> Unit
) {
    val hasZoom = values.has("zoom")
    val hasFocus = values.has("focus")
    val zoomRange = limits(ranges, "zoom", 180.0)
    val focusRange = limits(ranges, "focus", 100.0)
    var draft by remember { mutableStateOf<Pair<String, Double>?>(null) }
    val zoom = draft?.takeIf { it.first == "zoom" }?.second ?: values.readout("zoom")
    val focus = draft?.takeIf { it.first == "focus" }?.second ?: values.readout("focus")
    val currentZoom by rememberUpdatedState(zoom)
    val currentFocus by rememberUpdatedState(focus)
    val deliver by rememberUpdatedState(send)
    val precision by rememberUpdatedState(fine)
    Surface(modifier, shape = RoundedCornerShape(7.dp)) {
        Column {
            Canvas(Modifier.weight(1f).fillMaxWidth().semantics {
                contentDescription = "Drag the cyan beam edges vertically for zoom or the amber plane horizontally for focus."
            }.pointerInput(hasZoom, hasFocus, zoomRange, focusRange) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    val beam = Beam(size.width.toFloat(), size.height.toFloat(), density,
                        currentZoom, currentFocus, zoomRange, focusRange)
                    val x = down.position.x
                    val y = down.position.y
                    val control = beam.hit(x, y, hasZoom, hasFocus) ?: return@awaitEachGesture
                    val gain = if (precision) .1f else 1f
                    var last = 0L
                    var sent: Double? = null
                    down.consume()
                    try {
                        while (true) {
                            val point = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                            if (point.isConsumed) break
                            point.consume()
                            val delta = point.position - down.position
                            val distance = if (control == "focus") delta.x else delta.y
                            if (draft != null || abs(distance) > 2.dp.toPx()) {
                                val raw = if (control == "focus") beam.dragFocus(delta.x * gain)
                                    else beam.dragZoom(x, y, delta.y * gain)
                                val limits = if (control == "focus") focusRange else zoomRange
                                val value = (round(raw * 10) / 10).coerceIn(limits)
                                draft = control to value
                                val now = SystemClock.uptimeMillis()
                                if (sent != value && (!point.pressed || now - last >= SAMPLE_MS)) {
                                    deliver(changeValue(control, value, false))
                                    last = now
                                    sent = value
                                }
                            }
                            if (!point.pressed) break
                        }
                    } finally {
                        draft = null
                    }
                }
            }) {
                val beam = Beam(size.width, size.height, density, zoom, focus, zoomRange, focusRange)
                val center = beam.center
                val start = Offset(beam.left, center)
                val triangle = Path().apply {
                    moveTo(start.x, start.y)
                    lineTo(beam.right, center - beam.opening)
                    lineTo(beam.right, center + beam.opening)
                    close()
                }
                drawPath(triangle, Color(0x2648BDED))
                val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx()))
                drawLine(Color(0xFF456170), start, Offset(beam.right, center), 1.dp.toPx(), pathEffect = dash)
                for (side in listOf(-1, 1)) {
                    val edge = Offset(beam.right, center + side * beam.opening)
                    drawLine(beamColor, start, edge, 2.dp.toPx())
                    if (hasZoom) {
                        val handle = Offset(beam.right, center + side * beam.handle)
                        drawLine(beamColor, edge, handle, 1.dp.toPx(), pathEffect = dash)
                        drawCircle(Color(0xFFCFFAFF), 9.dp.toPx(), handle)
                        drawCircle(Color(0xFF1BD6EC), 7.dp.toPx(), handle)
                    }
                }
                if (hasFocus) {
                    drawLine(planeColor, Offset(beam.plane, center - beam.planeHeight),
                        Offset(beam.plane, center + beam.planeHeight), 3.dp.toPx())
                    drawCircle(Color(0xFFFFF0D2), 9.dp.toPx(), Offset(beam.plane, center))
                    drawCircle(planeColor, 7.dp.toPx(), Offset(beam.plane, center))
                }
            }
            Row(Modifier.fillMaxWidth().padding(bottom = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp, Alignment.CenterHorizontally)) {
                if (hasZoom) Text("Zoom " + displayValue(zoom, "°"), color = beamColor, fontSize = 13.sp)
                if (hasFocus) Text("Focus " + displayValue(focus, "%"), color = planeColor, fontSize = 13.sp)
            }
        }
    }
}
