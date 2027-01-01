package de.tosklight.remote

import androidx.compose.ui.geometry.Offset
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FocusTest {
    @Test fun onlySupportedControlsAppearIncludingMixedLevelsAndPartialSelections() {
        val values = JSONObject("""{"fog":null,"fan":60,"red":null,"green":0.2,"blue":1}""")
        assertEquals(listOf("fog", "fan"), levelAttributes(values))
        assertTrue(values.hasColor())
        assertNull(DeskRgb.read(values))
        assertNull(values.readout("fog"))
        assertEquals(60.0, values.readout("fan")!!, 0.0)
        values.remove("blue")
        values.remove("fog")
        assertFalse(values.hasColor())
        assertEquals(listOf("fan"), levelAttributes(values))
        assertEquals(listOf("dimmer", "fan"), levelAttributes(values.put("dimmer", 30)))
        for (attribute in listOf("fog", "fan")) {
            val action = changeValue(attribute, 42.5, false)
            assertEquals("value", action.getString("type"))
            assertEquals(attribute, action.getString("attribute"))
            assertFalse(action.getBoolean("relative"))
            assertEquals(42.5, action.getDouble("value"), 0.0)
        }
    }

    @Test fun wheelIsClockwiseFromRedWithWhiteAtTheCenter() {
        val expected = listOf(
            DeskRgb(1f, 0f, 0f), DeskRgb(1f, 1f, 0f), DeskRgb(0f, 1f, 0f),
            DeskRgb(0f, 1f, 1f), DeskRgb(0f, 0f, 1f), DeskRgb(1f, 0f, 1f)
        )
        for ((i, color) in expected.withIndex()) {
            val point = WheelPoint(i / 6f, 1f)
            assertEquals(color, point.rgb())
            assertEquals(point, color.point())
            val action = color.action()
            assertEquals("color", action.getString("type"))
            assertEquals(color, DeskRgb.read(action))
            assertFalse(action.has("dimmer"))
            assertFalse(action.has("white_blend"))
        }
        assertEquals(expected.first(), WheelPoint.at(Offset(0f, -100f), 100f, 0f).rgb())
        assertEquals(WheelPoint(.25f, .5f), WheelPoint.at(Offset(50f, 0f), 100f, 0f))
        assertEquals(WheelPoint(.5f, 1f), WheelPoint.at(Offset(0f, 200f), 100f, 0f))
        assertEquals(WheelPoint(.75f, 1f), WheelPoint.at(Offset(-100f, 0f), 100f, 0f))
        assertEquals(WheelPoint(.7f, 0f), WheelPoint.at(Offset.Zero, 100f, .7f))
        val white = DeskRgb(1f, 1f, 1f)
        assertEquals(white, WheelPoint.at(Offset.Zero, 100f, .7f).rgb())
        val neutral = white.point(.5f)
        assertEquals(DeskRgb(.5f, 1f, 1f), neutral.copy(saturation = .5f).rgb())
        assertEquals(WheelPoint(0f, 0f), DeskRgb(0f, 0f, 0f).point())
        val marker = WheelPoint(.875f, .67f)
        val recovered = WheelPoint.at(marker.offset(80f), 80f, 0f)
        assertEquals(marker.hue, recovered.hue, .0001f)
        assertEquals(marker.saturation, recovered.saturation, .0001f)
    }

    @Test fun whiteControlsAreOptionalUseDeskUnitsAndPreserveMixedReadouts() {
        val values = JSONObject("""{"white_blend":null,"duv":0,"temperature":4000}""")
        val ranges = JSONObject("""{"temperature":[2000,10000],"duv":[0,0]}""")
        assertTrue(ColorChannel.available(JSONObject(), ranges).isEmpty())
        val controls = ColorChannel.available(values, ranges)
        assertEquals(listOf("white_blend", "temperature", "duv"), controls.map { it.key })
        val (blend, temperature, duv) = controls
        assertNull(blend.level(values))
        assertEquals(.25f, temperature.level(values)!!, 0f)
        assertEquals(.5f, duv.level(values)!!, 0f)
        assertEquals("4000 K", temperature.display(.25f))
        assertEquals(2000.0, temperature.amount(-.2f), 0.0)
        assertEquals(10000.0, temperature.amount(1.1f), 0.0)
        for ((channel, expected) in controls.zip(listOf(25.0, 4000.0, -.015))) {
            val change = channel.action(.25f)
            assertEquals("value", change.getString("type"))
            assertEquals(channel.key, change.getString("attribute"))
            assertFalse(change.getBoolean("relative"))
            assertEquals(expected, change.getDouble("value"), .000001)
        }
    }
}
