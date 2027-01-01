package de.tosklight.remote

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import org.json.JSONObject
import kotlin.math.*

internal fun JSONObject.hasColor() = has("red") && has("green") && has("blue")

/** Red at noon, hue clockwise in turns, saturation from the center to the rim. */
internal data class WheelPoint(val hue: Float, val saturation: Float) {
    fun offset(radius: Float): Offset {
        val angle = hue * 2 * PI
        return Offset(sin(angle).toFloat(), -cos(angle).toFloat()) * (saturation * radius)
    }

    /** Color Intent is full-value RGB. Its output level belongs to the Dimmer. */
    fun rgb(): DeskRgb {
        val h = hue.coerceIn(0f, 1f) * 6f
        val low = 1f - saturation.coerceIn(0f, 1f)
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

    companion object {
        fun at(delta: Offset, radius: Float, previousHue: Float): WheelPoint {
            val distance = delta.getDistance()
            if (distance == 0f || radius <= 0f) return WheelPoint(previousHue, 0f)
            val turns = atan2(delta.x, -delta.y) / (2 * PI)
            return WheelPoint((if (turns < 0) turns + 1 else turns).toFloat(), (distance / radius).coerceIn(0f, 1f))
        }
    }
}

internal data class DeskRgb(val red: Float, val green: Float, val blue: Float) {
    val swatch get() = Color(red, green, blue)
    fun action() = JSONObject().put("type", "color")
        .put("red", red.toDouble()).put("green", green.toDouble()).put("blue", blue.toDouble())

    fun point(previousHue: Float = 0f): WheelPoint {
        val peak = maxOf(red, green, blue)
        val spread = peak - minOf(red, green, blue)
        if (spread == 0f) return WheelPoint(previousHue, 0f)
        val sector = when (peak) {
            red -> (green - blue) / spread
            green -> (blue - red) / spread + 2f
            else -> (red - green) / spread + 4f
        }
        return WheelPoint((if (sector < 0f) sector + 6f else sector) / 6f, spread / peak)
    }

    companion object {
        fun read(values: JSONObject): DeskRgb? {
            fun channel(name: String) = values.readout(name)?.toFloat()?.coerceIn(0f, 1f)
            return DeskRgb(channel("red") ?: return null, channel("green") ?: return null,
                channel("blue") ?: return null)
        }
    }
}

internal data class ColorChannel(val key: String, val label: String, val min: Double, val max: Double) {
    fun level(values: JSONObject): Float? = values.readout(key)?.let {
        ((it - min) / (max - min)).toFloat().coerceIn(0f, 1f)
    }

    fun amount(level: Float): Double = min + level.coerceIn(0f, 1f) * (max - min)
    fun action(level: Float) = changeValue(key, amount(level), false)
    fun display(level: Float) = when (key) {
        "temperature" -> "${amount(level).roundToInt()} K"
        "duv" -> "%+.4f".format(amount(level))
        else -> "${amount(level).roundToInt()}%"
    }

    companion object {
        private val channels = listOf(
            ColorChannel("white_blend", "White Blend", 0.0, 100.0),
            ColorChannel("temperature", "Temperature", 1000.0, 20000.0),
            ColorChannel("duv", "Duv", -.03, .03)
        )

        fun available(values: JSONObject, ranges: JSONObject?) = channels.filter { values.has(it.key) }.map { channel ->
            val range = ranges?.optJSONArray(channel.key) ?: return@map channel
            val min = range.optDouble(0)
            val max = range.optDouble(1)
            if (min.isFinite() && max.isFinite() && min < max) channel.copy(min = min, max = max) else channel
        }
    }
}
