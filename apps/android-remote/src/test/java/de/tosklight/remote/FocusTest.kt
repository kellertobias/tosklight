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

    @Test fun colorPlaneMatchesDeskHueAndSaturationWithoutChangingDimmer() {
        val expected = listOf(
            DeskRgb(1f, 0f, 0f), DeskRgb(1f, 1f, 0f), DeskRgb(0f, 1f, 0f),
            DeskRgb(0f, 1f, 1f), DeskRgb(0f, 0f, 1f), DeskRgb(1f, 0f, 1f)
        )
        for ((i, color) in expected.withIndex()) {
            val point = Offset(i / 6f, 0f)
            assertEquals(color, DeskRgb.at(point))
            assertEquals(point, color.point())
            val action = color.action()
            assertEquals("color", action.getString("type"))
            assertEquals(color, DeskRgb.read(action))
            assertFalse(action.has("dimmer"))
        }
        assertEquals(DeskRgb(1f, .5f, .5f), DeskRgb.at(Offset(1f, .5f)))
        assertEquals(DeskRgb(1f, 1f, 1f), DeskRgb.at(Offset(.7f, 1.4f)))
        assertEquals(expected.first(), DeskRgb.at(Offset(-1f, -.3f)))
        assertEquals(Offset(0f, 1f), DeskRgb(0f, 0f, 0f).point())
    }
}
