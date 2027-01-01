package de.tosklight.remote

import android.os.SystemClock
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import org.json.JSONObject
import kotlin.math.roundToInt

internal fun JSONObject.hasColor() = has("red") && has("green") && has("blue")

internal data class DeskRgb(val red: Float, val green: Float, val blue: Float) {
    val swatch get() = Color(red, green, blue)
    fun action() = JSONObject().put("type", "color")
        .put("red", red.toDouble()).put("green", green.toDouble()).put("blue", blue.toDouble())

    fun point(): Offset {
        val peak = maxOf(red, green, blue)
        val spread = peak - minOf(red, green, blue)
        if (spread == 0f) return Offset(0f, 1f)
        val sector = when (peak) {
            red -> (green - blue) / spread
            green -> (blue - red) / spread + 2f
            else -> (red - green) / spread + 4f
        }
        return Offset((if (sector < 0f) sector + 6f else sector) / 6f, 1f - spread / peak)
    }

    companion object {
        fun read(values: JSONObject): DeskRgb? {
            fun channel(name: String) = values.readout(name)?.toFloat()?.coerceIn(0f, 1f)
            return DeskRgb(channel("red") ?: return null, channel("green") ?: return null,
                channel("blue") ?: return null)
        }

        /** Same plane as Control: hue left to right, saturation bottom to top. Dimmer is independent. */
        fun at(point: Offset): DeskRgb {
            val h = point.x.coerceIn(0f, 1f) * 6f
            val low = point.y.coerceIn(0f, 1f)
            val fraction = h - h.toInt()
            val rising = low + (1f - low) * fraction
            val falling = 1f - (1f - low) * fraction
            return when (h.toInt() % 6) {
                0 -> DeskRgb(1f, rising, low)
                1 -> DeskRgb(falling, 1f, low)
                2 -> DeskRgb(low, 1f, rising)
                3 -> DeskRgb(low, falling, 1f)
                4 -> DeskRgb(rising, low, 1f)
                else -> DeskRgb(1f, low, falling)
            }
        }
    }
}

@Composable
internal fun ColorButton(values: JSONObject, modifier: Modifier, send: (JSONObject) -> Unit) {
    val current = DeskRgb.read(values)
    var open by remember { mutableStateOf(false) }
    Surface(onClick = { open = true }, modifier = modifier.height(58.dp),
        color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)) {
        Column(Modifier.padding(6.dp), verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Color", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            if (current == null) Text("Mixed", fontSize = 12.sp)
            else Box(Modifier.fillMaxWidth().height(16.dp).background(current.swatch, RoundedCornerShape(4.dp)))
        }
    }
    if (open) ColorPicker(current, { send(it.action()) }) { open = false }
}

private val quickColors = listOf("Red", "Yellow", "Green", "Cyan", "Blue", "Magenta", "Open")

@Composable
private fun ColorPicker(current: DeskRgb?, change: (DeskRgb) -> Unit, close: () -> Unit) {
    var drag by remember { mutableStateOf<Offset?>(null) }
    val point = drag ?: current?.point()
    val preview = drag?.let { DeskRgb.at(it) } ?: current
    val colors = MaterialTheme.colorScheme
    Dialog(onDismissRequest = close) {
        Surface(shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, colors.primary)) {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Color", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                    TextButton(onClick = close) { Text("Done") }
                }
                ColorPlane(point, { drag = it }, change)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (preview != null) Box(Modifier.size(32.dp)
                        .background(preview.swatch, RoundedCornerShape(4.dp)))
                    Text(colorReadout(point), fontSize = 14.sp)
                }
                for (row in 0..1) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (i in row * 4 until minOf(row * 4 + 4, quickColors.size)) {
                        val rgb = DeskRgb.at(if (i == 6) Offset(0f, 1f) else Offset(i / 6f, 0f))
                        Surface(onClick = { change(rgb) },
                            modifier = Modifier.weight(if (i == 6) 2f else 1f).height(48.dp)
                                .semantics { contentDescription = quickColors[i] },
                            color = rgb.swatch, shape = RoundedCornerShape(6.dp)) {
                            if (i == 6) Box(contentAlignment = Alignment.Center) {
                                Text("Open", color = Color.Black, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun ColumnScope.InlineColor(values: JSONObject, send: (JSONObject) -> Unit) {
    var drag by remember { mutableStateOf<Offset?>(null) }
    val point = drag ?: DeskRgb.read(values)?.point()
    ColorPlane(point, { drag = it }, { send(it.action()) }, Modifier.fillMaxWidth().weight(1f))
    Text(colorReadout(point), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

private fun colorReadout(point: Offset?) = if (point == null) "Mixed" else
    "Hue ${(point.x * 360).roundToInt()}°  ·  Saturation ${((1f - point.y) * 100).roundToInt()}%"

@Composable
private fun ColorPlane(point: Offset?, preview: (Offset?) -> Unit, change: (DeskRgb) -> Unit,
                       modifier: Modifier = Modifier.fillMaxWidth().aspectRatio(1.2f)) {
    val send by rememberUpdatedState(change)
    val spectrum = remember { Brush.horizontalGradient((0..6).map { DeskRgb.at(Offset(it / 6f, 0f)).swatch }) }
    val white = remember { Brush.verticalGradient(listOf(Color.White.copy(alpha = 0f), Color.White)) }
    Canvas(modifier.clip(RoundedCornerShape(6.dp))
        .semantics { contentDescription = "Color picker. Hue left to right, saturation bottom to top." }
        .pointerInput(Unit) {
            awaitEachGesture {
                var touch = awaitFirstDown()
                var last = 0L
                var sent: DeskRgb? = null
                try {
                    while (true) {
                        touch.consume()
                        val position = Offset((touch.position.x / size.width.coerceAtLeast(1)).coerceIn(0f, 1f),
                            (touch.position.y / size.height.coerceAtLeast(1)).coerceIn(0f, 1f))
                        preview(position)
                        val rgb = DeskRgb.at(position)
                        val now = SystemClock.uptimeMillis()
                        if (sent != rgb && (sent == null || !touch.pressed || now - last >= SAMPLE_MS)) {
                            send(rgb)
                            last = now
                            sent = rgb
                        }
                        if (!touch.pressed) break
                        touch = awaitPointerEvent().changes.firstOrNull { it.id == touch.id } ?: break
                        if (touch.isConsumed) break
                    }
                } finally {
                    preview(null)
                }
            }
        }) {
        drawRect(spectrum)
        drawRect(white)
        if (point != null) {
            val margin = 10.dp.toPx().coerceAtMost(size.minDimension / 2)
            val center = Offset((point.x * size.width).coerceIn(margin, size.width - margin),
                (point.y * size.height).coerceIn(margin, size.height - margin))
            drawCircle(Color.Black, 8.dp.toPx(), center, style = Stroke(4.dp.toPx()))
            drawCircle(Color.White, 8.dp.toPx(), center, style = Stroke(2.dp.toPx()))
        }
    }
}
