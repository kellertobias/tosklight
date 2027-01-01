package de.tosklight.remote

import android.os.SystemClock
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.json.JSONObject
import kotlin.math.roundToInt

internal class FocusColor(
    val values: JSONObject,
    val channels: List<ColorChannel>,
    val point: WheelPoint?,
    val lastHue: Float,
    val send: (JSONObject) -> Unit,
    val choose: (WheelPoint) -> Unit
)

@Composable
internal fun rememberFocusColor(values: JSONObject, ranges: JSONObject?, send: (JSONObject) -> Unit): FocusColor {
    // At white the RGB readback has lost hue. Keep it across the inline and expanded views
    // so increasing Saturation again returns to the color the operator just picked.
    var lastHue by remember { mutableFloatStateOf(0f) }
    val point = DeskRgb.read(values)?.point(lastHue)
    if (point != null && point.saturation > 0f) LaunchedEffect(point.hue) { lastHue = point.hue }
    return FocusColor(values, ColorChannel.available(values, ranges), point, lastHue, send) { value ->
        lastHue = value.hue
        send(value.rgb().action())
    }
}

@Composable
internal fun ColorButton(picker: FocusColor, modifier: Modifier) {
    var open by remember { mutableStateOf(false) }
    Surface(onClick = { open = true }, modifier = modifier.height(48.dp),
        color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline)) {
        Row(Modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally)) {
            val color = picker.point?.rgb()?.swatch
            Box(Modifier.size(16.dp).background(color ?: MaterialTheme.colorScheme.outline, CircleShape)
                .semantics { if (color == null) stateDescription = "Mixed" })
            Text("Color", fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1)
        }
    }
    if (open) ColorPicker(picker) { open = false }
}

private val quickColors = listOf("Red", "Yellow", "Green", "Cyan", "Blue", "Magenta", "Open")

@Composable
private fun QuickColors(picker: FocusColor) {
    for (row in 0..1) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (i in row * 4 until minOf(row * 4 + 4, quickColors.size)) {
            val point = if (i == 6) WheelPoint(picker.lastHue, 0f) else WheelPoint(i / 6f, 1f)
            Surface(onClick = { picker.choose(point) },
                modifier = Modifier.weight(if (i == 6) 2f else 1f).height(48.dp)
                    .semantics { contentDescription = quickColors[i] },
                color = point.rgb().swatch, shape = RoundedCornerShape(6.dp)) {
                if (i == 6) Box(contentAlignment = Alignment.Center) {
                    Text("Open", color = Color.Black, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun ColorPicker(picker: FocusColor, close: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.padding(10.dp).widthIn(max = 440.dp).fillMaxWidth(),
            shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, colors.primary)) {
            BoxWithConstraints(Modifier.padding(12.dp)) {
                // Reserve space for the heading, controls and swatches before sizing the wheel.
                // Only compact landscape or split-screen windows need to scroll.
                val controls = 4 + picker.channels.size
                val wheel = (maxHeight - (controls * 54).dp).coerceIn(120.dp, maxWidth.coerceAtLeast(120.dp))
                Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(Modifier.height(48.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Color", Modifier.weight(1f), style = MaterialTheme.typography.titleLarge)
                        picker.point?.let {
                            Text("${(it.hue * 360).roundToInt() % 360}°", fontSize = 14.sp)
                            Spacer(Modifier.width(6.dp))
                            Box(Modifier.size(28.dp).background(it.rgb().swatch, RoundedCornerShape(4.dp)))
                        } ?: Text("Mixed")
                        TextButton(onClick = close) { Text("Done") }
                    }
                    ColorWheel(picker, Modifier.fillMaxWidth().height(wheel))
                    Saturation(picker)
                    for (channel in picker.channels) key(channel.key) {
                        DeskFader(channel.label, channel.level(picker.values), Modifier.fillMaxWidth().height(48.dp),
                            format = channel::display) { picker.send(channel.action(it)) }
                    }
                    QuickColors(picker)
                }
            }
        }
    }
}

@Composable
internal fun ColumnScope.InlineColor(picker: FocusColor) {
    ColorWheel(picker, Modifier.fillMaxWidth().weight(1f))
    Saturation(picker)
}

@Composable
private fun Saturation(picker: FocusColor) {
    DeskFader("Saturation", picker.point?.saturation, Modifier.fillMaxWidth().height(48.dp)) {
        picker.choose(WheelPoint(picker.point?.hue ?: picker.lastHue, it))
    }
}

@Composable
private fun ColorWheel(picker: FocusColor, modifier: Modifier) {
    val current by rememberUpdatedState(picker)
    var drag by remember { mutableStateOf<WheelPoint?>(null) }
    val point = drag ?: picker.point
    val spectrum = remember { Brush.sweepGradient((0..6).map { WheelPoint(it / 6f, 1f).rgb().swatch }) }
    Canvas(modifier
        .semantics { contentDescription = "Color picker. Red at the top, white at the center." }
        .pointerInput(Unit) {
            awaitEachGesture {
                var touch = awaitFirstDown()
                val center = Offset(size.width / 2f, size.height / 2f)
                val radius = minOf(center.x, center.y)
                if (radius <= 0f || (touch.position - center).getDistance() > radius) return@awaitEachGesture
                var last = 0L
                var sent: WheelPoint? = null
                try {
                    while (true) {
                        touch.consume()
                        val next = WheelPoint.at(touch.position - center, radius, drag?.hue ?: current.lastHue)
                        drag = next
                        val now = SystemClock.uptimeMillis()
                        if (next != sent && (sent == null || !touch.pressed || now - last >= SAMPLE_MS)) {
                            current.choose(next)
                            last = now
                            sent = next
                        }
                        if (!touch.pressed) break
                        touch = awaitPointerEvent().changes.firstOrNull { it.id == touch.id } ?: break
                        if (touch.isConsumed) break
                    }
                } finally {
                    drag = null
                }
            }
        }) {
        val radius = size.minDimension / 2
        if (radius <= 0f) return@Canvas
        rotate(-90f) { drawCircle(spectrum, radius) }
        drawCircle(Brush.radialGradient(listOf(Color.White, Color.White.copy(alpha = 0f)), center, radius), radius)
        if (point != null) {
            val marker = center + point.offset(radius - 10.dp.toPx().coerceAtMost(radius))
            drawCircle(Color.Black, 8.dp.toPx(), marker, style = Stroke(4.dp.toPx()))
            drawCircle(Color.White, 8.dp.toPx(), marker, style = Stroke(2.dp.toPx()))
        }
    }
}
