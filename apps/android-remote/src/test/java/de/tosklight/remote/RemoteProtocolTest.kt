package de.tosklight.remote

import okhttp3.tls.HeldCertificate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.util.UUID

class RemoteProtocolTest {
    private val id = "11b193a8-b839-4e27-aad9-bdeb8270fa90"
    private val token = "A".repeat(43)
    private fun invitation() = JSONObject().put("version", 1).put("desk_id", id)
        .put("invitation", token).put("fingerprint", "fe".repeat(32))
        .put("port", 25000).put("addresses", JSONArray().put("192.168.1.50"))

    @Test fun resolvesOnlyLiteralPrivateDeskAddresses() {
        for (host in listOf("127.0.0.1", "8.8.8.8", "192.168.1.256", "172.32.0.1", "172.15.0.1",
            "10.1.2.3@remote", "10.1.2.3:8000", "10.1.2.3/extra", "192.168.010.1", "desk.local", "::1")) {
            assertFalse(host, isDeskAddress(host))
        }
        for (host in listOf("10.0.0.1", "172.16.0.1", "172.31.0.1", "192.168.127.1", "169.254.2.3")) {
            assertTrue(host, isDeskAddress(host))
        }
        assertEquals(25000, remotePort(5000))
        assertEquals(65535, remotePort(45535))
        assertEquals(25536, remotePort(45536))
    }

    @Test fun pairsOnlyWithTheDeskInTheInvitation() {
        val code = PairCode.parse(invitation().toString())
        assertEquals(UUID.fromString(id), code.id)
        assertEquals("https://192.168.1.50:25000/api/v2/remote/pair", code.endpoints.single().pairUrl)
        assertEquals("wss://192.168.1.50:25000/api/v2/remote/live", code.endpoints.single().liveUrl)
        val request = JSONObject(code.request(" Phone "))
        assertEquals("Phone", request.getString("name"))
        assertEquals(token, request.getString("invitation"))
        assertNotNull(UUID.fromString(request.getString("request_id")))
        for ((key, value) in listOf(
            "version" to 2, "port" to 65536, "port" to 0, "addresses" to JSONArray(),
            "addresses" to JSONArray().put("192.168.1.50").put("example.org"),
            "desk_id" to "1-1-1-1-1", "invitation" to "", "fingerprint" to "z".repeat(64),
        )) {
            assertTrue(key, runCatching { PairCode.parse(invitation().put(key, value).toString()) }.isFailure)
        }
    }

    @Test fun authenticatesTheFullCertificateEvenIfTwoCertificatesHaveTheSameKey() {
        val original = HeldCertificate.Builder().commonName("tosklight.local").build()
        val replaced = HeldCertificate.Builder().commonName("tosklight.local")
            .keyPair(original.keyPair).serialNumber(42L).build()
        val fingerprint = MessageDigest.getInstance("SHA-256").digest(original.certificate.encoded)
            .joinToString("") { "%02x".format(it) }
        val pin = DeskPin(fingerprint)
        pin.checkServerTrusted(arrayOf(original.certificate), "EC")
        assertThrows(CertificateException::class.java) {
            pin.checkServerTrusted(arrayOf(replaced.certificate, original.certificate), "EC")
        }
    }

    private fun state() = JSONObject().put("type", "state").put("show_id", id)
        .put("selected", JSONArray().put(42)).put("locked", false).put("preload", false)
        .put("command", "").put("values", JSONObject()).put("ranges", JSONObject())

    private fun snapshot() = state().put("type", "snapshot").put("show_name", "Rig")
        .put("fixtures", JSONArray()).put("groups", JSONArray()).put("patch", JSONArray().put(42))
        .put("playbacks", JSONArray()).put("presets", JSONArray())

    @Test fun statePreservesPatchAndCannotReplaceASnapshotFromAnotherShow() {
        val before = applyControl(null, snapshot().put("patch_revision", 174L))
        val update = state().put("command", "G1").put("locked", true)
            .put("patch", JSONArray()).put("address_highlight", JSONObject().put("fixture", 42))
        val after = applyControl(before, update)
        assertEquals("", before.getString("command"))
        assertEquals("G1", after.getString("command"))
        assertTrue(after.getBoolean("locked"))
        assertSame(before.getJSONArray("patch"), after.getJSONArray("patch"))
        assertEquals(174L, after.getLong("patch_revision"))
        assertEquals(42, after.getJSONObject("address_highlight").getInt("fixture"))
        assertThrows(IllegalArgumentException::class.java) { applyControl(null, state()) }
        assertThrows(IllegalArgumentException::class.java) {
            applyControl(before, update.put("show_id", UUID.randomUUID().toString()))
        }
    }

    @Test fun actionsAreUniqueAndBoundToTheCurrentUnlockedShow() {
        val action = JSONObject().put("type", "playback").put("page", 3).put("slot", 1).put("action", "go")
        val request = liveAction(snapshot(), action)
        assertEquals(3, request.getInt("page"))
        assertEquals(id, request.getString("show_id"))
        assertNotEquals(request.getString("request_id"), liveAction(snapshot(), action).getString("request_id"))
        assertFalse(action.has("request_id"))
        assertThrows(IllegalArgumentException::class.java) { liveAction(snapshot().put("locked", true), action) }
        assertThrows(IllegalArgumentException::class.java) {
            liveAction(snapshot(), action.put("show_id", UUID.randomUUID().toString()))
        }
    }

    @Test fun groupSelectionsAndPlaybackControlsFollowCompactUpdates() {
        val pools = JSONArray().put(JSONObject().put("page", 4).put("slot", 3).put("active", true))
        val live = applyControl(snapshot(), state().put("can_restore_selection", true).put("playbacks", pools)
            .put("selected_groups", JSONArray().put(7)).put("selected_fixture_count", 27))
        assertTrue(live.getBoolean("can_restore_selection"))
        assertFalse(applyControl(live, state().put("can_restore_selection", false)).getBoolean("can_restore_selection"))
        assertEquals(7, live.getJSONArray("selected_groups").getInt(0))
        assertEquals(27, live.getInt("selected_fixture_count"))
        assertSame(pools, live.getJSONArray("playbacks"))
        val controls = applyControl(live, state().put("selected_groups", JSONArray())
            .put("selected_fixture_count", 1))
        assertSame(pools, controls.getJSONArray("playbacks"))
        assertEquals(0, controls.getJSONArray("selected_groups").length())
        assertEquals(1, controls.getInt("selected_fixture_count"))
        assertEquals(0, applyControl(controls, state().put("playbacks", JSONArray()))
            .getJSONArray("playbacks").length())
    }
}
