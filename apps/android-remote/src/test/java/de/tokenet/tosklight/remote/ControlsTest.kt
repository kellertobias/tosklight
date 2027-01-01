package de.tokenet.tosklight.remote

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ControlsTest {
    @Test fun keypadUsesTheDeskKeyNames() {
        val expected = mapOf(
            "Group" to "group", "Thru" to "thru", "+" to "plus", "−" to "minus",
            "At" to "at", "Full" to "full", "⌫" to "backspace", "." to "dot",
            "Clear" to "clear", "Enter" to "enter", "7" to "7",
            "Prev" to "prev", "Highlight" to "highlight", "Next" to "next", "All" to "all"
        )
        for ((key, name) in expected) {
            assertEquals("key", deskKey(key).getString("type"))
            assertEquals(name, deskKey(key).getString("key"))
        }
    }

    @Test fun fixturesToggleWhileGroupsReplaceAndCountsExcludeGroupMembers() {
        val state = JSONObject("""{"selected":[52,2,17],"fixtures":[{"id":2,"name":"Left wash"}]}""")
        assertEquals(listOf(52L, 2L, 17L), state.selection())
        val fixture = poolEntries(state.getJSONArray("fixtures")).single()
        assertTrue(fixture.matches("WASH"))
        assertTrue(fixture.matches("2"))
        val remove = fixture.select(groups = false, picked = true)
        assertEquals("fixture", remove.getString("type"))
        assertEquals(2L, remove.getLong("id"))
        assertTrue(remove.getBoolean("remove"))
        assertTrue(remove.getBoolean("add"))
        assertFalse(fixture.select(groups = false, picked = false).has("remove"))
        val group = fixture.select(groups = true, picked = true)
        assertEquals("group", group.getString("type"))
        assertFalse(group.getBoolean("add"))
        assertFalse(group.has("remove"))
        assertEquals("0 groups · 3 fixtures selected", selectionSummary(state))
        state.put("selected_groups", JSONArray("[1,4]")).put("selected_fixture_count", 1)
        assertEquals("2 groups · 1 fixture selected", selectionSummary(state))
        assertEquals("1 group · 0 fixtures selected", selectionSummary(state.put("selected_groups", JSONArray("[1]")).put("selected_fixture_count", 0)))
    }

    @Test fun matchingPresetNumbersInDifferentFamiliesStayDistinct() {
        val entries = poolEntries(JSONArray("""[
            {"id":5,"name":"Red","family":"color"},
            {"id":5,"name":"Fan","family":"position"}
        ]"""))
        assertEquals(listOf("color", "position"), entries.map { it.recall().getString("family") })
        for (entry in entries) {
            assertEquals("preset", entry.recall().getString("type"))
            assertEquals(5L, entry.recall().getLong("id"))
        }
    }

    @Test fun playbackSendsTheDisplayedPageAndOnlyOffersActionsAdvertisedByTheDesk() {
        val rows = playbacks(JSONArray("""[
            {"page":1,"slot":4,"active":true,"actions":["go","off"]},
            {"page":2,"slot":4,"active":false,"actions":["on","off"]},
            {"page":2,"slot":5,"active":false,"actions":["go"]},
            {"page":2,"slot":6,"active":false,"actions":["unsupported"]}
        ]"""))
        assertEquals(3, rows.size)
        assertTrue(rows[0].active)
        assertEquals(listOf("off", "go"), rows[0].buttons.map { it.legacy })
        assertEquals(listOf("off", "on"), rows[1].buttons.map { it.legacy })
        assertEquals(listOf("go"), rows[2].buttons.map { it.legacy })
        val frame = rows[1].button(rows[1].buttons.last(), true)
        assertEquals("playback", frame.getString("type"))
        assertEquals(2, frame.getInt("page"))
        assertEquals(4, frame.getInt("slot"))
        assertEquals("on", frame.getString("action"))
    }

    @Test fun playbackUsesConfiguredButtonsAndFaderAddressesOverLegacyActions() {
        val rows = playbacks(JSONArray("""[
            {"page":2,"slot":4,"actions":["go"],"buttons":[
                {"number":2,"label":"FLASH","momentary":true},
                {"number":3,"label":"Next","momentary":false}
            ],"faders":[{"number":1,"label":"Master","value":0.65}]},
            {"page":2,"slot":5,"buttons":[],"faders":[{"number":2,"label":"Speed","value":0.25}]},
            {"page":2,"slot":6,"actions":["go"],"buttons":[],"faders":[]}
        ]"""))
        assertEquals(2, rows.size)
        val item = rows.first()
        assertEquals(listOf("FLASH", "Next"), item.buttons.map { it.label })
        val flash = item.buttons.first()
        assertTrue(flash.momentary)
        for (down in listOf(true, false)) {
            val payload = item.button(flash, down)
            assertEquals("playback_button", payload.getString("type"))
            assertEquals(2, payload.getInt("page"))
            assertEquals(4, payload.getInt("slot"))
            assertEquals(2, payload.getInt("number"))
            assertEquals(down, payload.getBoolean("pressed"))
        }
        val onlyFader = rows.last()
        val fader = onlyFader.faders.single()
        assertEquals(.25f, fader.value, .0001f)
        val payload = onlyFader.fader(fader, .75f)
        assertEquals("playback_fader", payload.getString("type"))
        assertEquals(2, payload.getInt("page"))
        assertEquals(5, payload.getInt("slot"))
        assertEquals(2, payload.getInt("number"))
        assertEquals(.75, payload.getDouble("value"), .0001)
    }

    @Test fun joystickHasACenterDeadZoneAndAccelerationWithoutCatchUpAfterAStall() {
        assertTrue(aimChanges(.08f, -.07f, 50L, false).isEmpty())
        assertTrue(aimChanges(0f, 0f, 50L, true).isEmpty())
        val pan = aimChanges(1f, 0f, 50L, false).single()
        assertEquals("pan", pan.getString("attribute"))
        assertTrue(pan.getBoolean("relative"))
        assertEquals(6.0, pan.getDouble("value"), .0001)
        assertEquals(-.6, aimChanges(-1f, 0f, 1000L, true).single().getDouble("value"), .0001)
        assertEquals(1.5, aimChanges(.54f, 0f, 50L, false).single().getDouble("value"), .0001)
        val tilt = aimChanges(0f, -1f, 50L, false).single()
        assertEquals("tilt", tilt.getString("attribute"))
        assertEquals(4.5, tilt.getDouble("value"), .0001)
    }

    @Test fun beamPlaneAndEdgesPreserveGrabOffsetAndStayInsideSuppliedBounds() {
        val beam = Beam(320f, 200f, 1f, 30.0, 40.0, 5.0..70.0, 0.0..100.0)
        assertEquals("focus", beam.hit(beam.plane, beam.center, true, true))
        assertEquals("zoom", beam.hit(beam.right, beam.center - beam.handle, true, true))
        assertEquals(40.0, beam.dragFocus(0f), .0001)
        assertEquals(100.0, beam.dragFocus(400f), .0001)
        assertEquals(30.0, beam.dragZoom(beam.right, 20f, 0f), .0001)
        assertEquals(70.0, beam.dragZoom(beam.right, 20f, -100f), .0001)
        assertEquals(5.0, beam.dragZoom(beam.right, 180f, -100f), .0001)
        val absolute = changeValue("zoom", 32.5, false)
        assertEquals("value", absolute.getString("type"))
        assertFalse(absolute.getBoolean("relative"))
        assertEquals(32.5, absolute.getDouble("value"), 0.0)
    }
}
