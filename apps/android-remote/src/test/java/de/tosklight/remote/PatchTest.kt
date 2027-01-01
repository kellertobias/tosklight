package de.tosklight.remote

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PatchTest {
    private val id = "11111111-1111-4111-8111-111111111111"
    private val mode = "22222222-2222-4222-8222-222222222222"
    private val profile = JSONObject("""{
      "id":"$id","revision":7,"name":"Rail","manufacturer":"Rig",
      "modes":[{"id":"$mode","name":"Dual","splits":[{"number":2,"footprint":3},{"number":1,"footprint":2}]}]
    }""")
    private val reference = """ "patch_record_schema":1,"fixture_number":10,"name":"Wash",
        "profile_id":"$id","profile_revision":7,"mode_id":"$mode" """
    private val row = PatchRow(10, "Wash", "Rig Rail", "Dual", 1, 2, 2, 13, 3)

    @Test fun addressEditorRequiresTheExactUnlockedLivePatchAndChecksSlotBounds() {
        val live = Patch(id, "Live", 0L, listOf(row))
        val snapshot = live.json().put("locked", false)
        fun edit() = AddressEdit.live(row, live, live, snapshot)
        assertNull(edit()) // Older desk
        snapshot.put("patch_revision", 8L)
        assertNull(AddressEdit.live(row, live.copy(savedAt = 123), live, snapshot))
        assertNull(AddressEdit.live(row, live, null, snapshot))
        val address = requireNotNull(edit())
        assertTrue(address.matches(snapshot))
        assertNull(address.move(0, 1))
        assertNull(address.move(65536, 1))
        assertNull(address.move(1, 0))
        assertNull(address.move(1, 511))
        assertNull(address.move(2, 13))
        assertNull(address.move(null, null))
        val move = requireNotNull(address.move(65535, 510))
        val frame = move.action()
        assertEquals("patch_address", frame.getString("type"))
        assertEquals(id, frame.getString("show_id"))
        assertEquals(row, PatchRow.read(frame.getJSONObject("row")))
        assertEquals(65535, frame.getInt("universe"))
        assertEquals(510, frame.getInt("address"))
        assertEquals(8L, frame.getLong("expected_patch_revision"))
        assertFalse(address.matches(live.copy(rows = listOf(row.copy(instance = 2))).json()
            .put("locked", false).put("patch_revision", 8)))
        assertFalse(address.matches(snapshot.put("patch_revision", 9L)))
        assertFalse(address.matches(snapshot.put("patch_revision", 8L).put("show_id", mode)))
        assertNull(edit())
        assertFalse(address.matches(snapshot.put("show_id", id).put("locked", true)))
        assertNull(edit())
    }

    @Test fun revertRequiresAnAcknowledgementAndTheSameUpdatedBlockAndCanRestoreUnpatched() {
        for (prior in listOf(row, row.copy(instance = 0, address = null, universe = null))) {
            val edit = AddressEdit(id, 12L, prior)
            val move = requireNotNull(edit.move(3, 92))
            val after = AddressEdit(id, 13L, move.destination)
            val pending = PatchEdits().begin("write", move)
            assertNull(pending.revert(after))
            assertSame(pending, pending.resolve("other", true))
            assertNull(pending.resolve("write", false).revert(after))
            val edits = pending.resolve("write", true)
            assertNull(edits.revert(edit))
            assertNull(edits.revert(after.copy(revision = 12L)))
            assertNull(edits.revert(after.copy(show = mode)))
            assertNull(edits.revert(after.copy(row = move.destination.copy(address = 93))))
            assertNull(edits.revert(after.copy(row = move.destination.copy(mode = "Other"))))
            val back = requireNotNull(edits.revert(after))
            val frame = back.action()
            assertEquals(move.destination, PatchRow.read(frame.getJSONObject("row")))
            assertEquals(13L, frame.getLong("expected_patch_revision"))
            assertTrue(frame.has("universe") && frame.has("address"))
            assertEquals(prior.universe, frame.optionalNumber("universe"))
            assertEquals(prior.address, frame.optionalNumber("address"))
            val reverting = edits.begin("back", back)
            assertEquals(back, reverting.resolve("back", false).revert(after))
            assertNull(reverting.resolve("back", true).revert(after))
        }
    }

    @Test fun dipPositionsForBothConventions() {
        for (offset in listOf(false, true)) {
            for (address in 1..512) {
                val switches = dipSwitches(address, offset)
                if (address == 512 && !offset) assertNull(switches)
                else {
                    val active = requireNotNull(switches)
                    assertTrue(active.all { it in 1..9 })
                    assertEquals(if (offset) address - 1 else address, active.sumOf { 1 shl (it - 1) })
                }
            }
            assertNull(dipSwitches(0, offset))
            assertNull(dipSwitches(513, offset))
        }
        assertEquals(listOf(1, 3, 4), dipSwitches(13, false))
        assertEquals(emptyList<Int>(), dipSwitches(1, true))
    }

    @Test fun roundTripAndSearchKeepCopiesAndUnpatchedSplits() {
        val copy = row.copy(instance = 2, universe = null, address = null, name = "Balcony")
        assertTrue(row.showInAddressList)
        assertFalse(copy.showInAddressList)
        assertTrue(copy.copy(instance = 0).showInAddressList)
        val patch = Patch(id, "Show", 123L, listOf(row, copy))
        assertEquals(patch, Patch.read(JSONObject(patch.json().toString())))
        assertNotEquals(row.key, copy.key)
        assertTrue(row.matches("2.13"))
        assertTrue(row.matches("2.013"))
        assertTrue(row.matches("rail"))
        assertTrue(copy.matches("BALCONY"))
        assertEquals("Unpatched", copy.location)
    }

    @Test fun independentBindingsAndVirtualEntries() {
        val decoder = PatchDecoder { profileId, revision ->
            assertEquals(id, profileId)
            assertEquals(7L, revision)
            profile
        }
        decoder.accept(JSONObject("""{
          $reference, "universe":7, "address":45,
          "split_patches":[{"split":1},{"split":2,"universe":2,"address":510}],
          "multipatch":[{"name":"Balcony","split_patches":[
            {"split":2,"universe":6,"address":3},{"split":1,"universe":6,"address":1}]}]
        }"""))
        decoder.accept(JSONObject("""{"virtual_fixture_number":1}"""))
        val rows = decoder.rows()
        assertEquals(listOf(1, 2, 1, 2), rows.map { it.split })
        assertEquals(listOf(0, 0, 1, 1), rows.map { it.instance })
        assertEquals(listOf(2, 3, 2, 3), rows.map { it.footprint })
        assertEquals(listOf(null, 510, 1, 3), rows.map { it.address })
        assertEquals(listOf(null, 2, 6, 6), rows.map { it.universe })
        assertEquals(listOf("Wash", "Wash", "Balcony", "Balcony"), rows.map { it.name })
        assertTrue(rows.all { it.id == 10L && it.model == "Rig Rail" && it.mode == "Dual" })
    }

    @Test fun legacyInlineFallbackAndCopies() {
        val decoder = PatchDecoder { _, _ -> error("Inline fixture doesn't need a profile lookup") }
        decoder.accept(JSONObject("""{
          "name":"Wash","definition":{"manufacturer":"Rig","model":"Mini","mode":"8-bit","footprint":1},
          "address":512,"universe":1,"multipatch":[{"name":" ","universe":2,"address":4}]
        }"""))
        val rows = decoder.rows()
        assertTrue(rows.all { it.id == 1L && it.model == "Rig Mini" && it.name == "Wash" })
        assertEquals(listOf(512, 4), rows.map { it.address })
    }

    @Test fun malformedBindingsNeverYieldPartialAddresses() {
        for (binding in listOf(
            """{"split":1,"universe":1,"address":512},{"split":2}""",
            """{"split":1,"universe":1},{"split":2}""",
            """{"split":1,"universe":1,"address":0},{"split":2}""",
            """{"split":1},{"split":1}""",
            """{"split":1}"""
        )) {
            val decoder = PatchDecoder { _, _ -> profile }
            val record = JSONObject("""{$reference,"split_patches":[$binding]}""")
            assertThrows(IllegalArgumentException::class.java) { decoder.accept(record) }
        }
    }

    @Test fun highlightChecksTheOriginalShowExactAddressAndLiveDeskState() {
        val patch = Patch(id, "Show", 0L, listOf(row))
        val high = JSONObject().put("suppressed", false)
        val desk = patch.json().put("locked", false).put("address_highlight", high)
        fun action(item: PatchRow = row) = highlightControl(item, id, patch, desk).action
        val on = requireNotNull(action())
        assertEquals("address_highlight", on.getString("type"))
        assertTrue(on.getBoolean("active"))
        assertEquals(id, on.getString("show_id"))
        assertEquals(row, PatchRow.read(on.getJSONObject("row")))
        assertNull(action(row.copy(address = 14)))
        assertNull(action(row.copy(instance = 0)))
        assertNull(highlightControl(row, mode, patch, desk).action)
        assertNull(highlightControl(row, id, null, null).action)
        high.put("suppressed", true)
        assertNull(action())
        high.put("fixture", row.id)
        assertFalse(requireNotNull(action()).getBoolean("active"))
        desk.put("locked", true)
        assertNull(action())
    }
}
