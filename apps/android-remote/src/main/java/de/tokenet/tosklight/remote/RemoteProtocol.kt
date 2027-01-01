package de.tokenet.tosklight.remote

import org.json.JSONObject
import java.util.UUID

/** QR and DNS-SD input must be literal addresses on a private IPv4 network. */
internal fun isDeskAddress(host: String): Boolean {
    val octets = host.split('.')
    if (octets.size != 4) return false
    val ip = octets.map {
        val n = it.toIntOrNull() ?: return false
        if (n !in 0..255 || it != n.toString()) return false
        n
    }
    return ip[0] == 10 ||
        (ip[0] == 172 && ip[1] in 16..31) ||
        (ip[0] == 192 && ip[1] == 168) ||
        (ip[0] == 169 && ip[1] == 254)
}

internal fun deskId(value: String): UUID = UUID.fromString(value).also {
    require(it.toString().equals(value, ignoreCase = true) && it != UUID(0, 0))
}

internal data class DeskEndpoint(val address: String, val port: Int) {
    init {
        require(isDeskAddress(address) && port in 1..65535)
    }

    val pairUrl get() = "https://$address:$port/api/v2/remote/pair"
    val liveUrl get() = "wss://$address:$port/api/v2/remote/live"
}

internal fun remotePort(controlPort: Int): Int {
    require(controlPort in 1..65535)
    return if (controlPort <= 45535) controlPort + 20000 else controlPort - 20000
}

private val fingerprintPattern = Regex("[0-9a-fA-F]{64}")
private val secretPattern = Regex("[A-Za-z0-9_-]{43}")

internal class PairCode private constructor(
    val id: UUID,
    val fingerprint: String,
    val endpoints: List<DeskEndpoint>,
    private val secret: String,
) {
    fun request(name: String): String = JSONObject()
        .put("request_id", UUID.randomUUID().toString())
        .put("name", name.trim().filterNot(Char::isISOControl).take(32).ifBlank { "Android" })
        .put("invitation", secret)
        .toString()

    companion object {
        fun parse(text: String): PairCode {
            require(text.toByteArray().size <= 4096)
            val json = JSONObject(text)
            require(json.get("version") == 1)
            val port = json.get("port") as Int
            val fingerprint = json.getString("fingerprint")
            val secret = json.getString("invitation")
            require(fingerprintPattern.matches(fingerprint) && secretPattern.matches(secret))
            val addresses = json.getJSONArray("addresses")
            require(addresses.length() in 1..16)
            return PairCode(
                deskId(json.getString("desk_id")), fingerprint,
                List(addresses.length()) { DeskEndpoint(addresses.getString(it), port) },
                secret,
            )
        }
    }
}

internal class PairedDesk(
    val id: UUID,
    val name: String,
    val endpoint: DeskEndpoint,
    val fingerprint: String,
    val token: String,
) {
    init {
        require(fingerprintPattern.matches(fingerprint) && secretPattern.matches(token))
    }
}

/** Only an initial snapshot may supply a new show or replace the patch and pools. */
internal fun applyControl(base: JSONObject?, frame: JSONObject): JSONObject {
    val show = frame.getString("show_id")
    deskId(show)
    require(frame.get("locked") is Boolean && frame.get("preload") is Boolean)
    frame.getJSONArray("selected")
    frame.getJSONObject("values")
    frame.getJSONObject("ranges")
    frame.getString("command")
    if (frame.getString("type") == "snapshot") {
        frame.getString("show_name")
        for (pool in listOf("fixtures", "groups", "presets", "playbacks")) frame.getJSONArray(pool)
        return frame
    }
    require(frame.getString("type") == "state" && base != null && base.getString("show_id") == show)
    // Shallow copy so a slider update neither reparses nor mutates a large patch.
    return JSONObject().apply {
        for (key in base.keys()) put(key, base.get(key))
        if (frame.has("playbacks")) put("playbacks", frame.getJSONArray("playbacks"))
        for (key in listOf("selected", "selected_groups", "selected_fixture_count", "can_restore_selection", "address_highlight", "command", "values", "ranges", "locked", "preload")) {
            put(key, frame.opt(key))
        }
    }
}

internal fun liveAction(state: JSONObject, input: JSONObject): JSONObject {
    require(!state.optBoolean("locked", true)) { "Unlock the desk before sending controls." }
    val show = state.getString("show_id")
    require(!input.has("show_id") || input.getString("show_id") == show) {
        "The show changed. Check the live patch."
    }
    return JSONObject().apply {
        for (key in input.keys()) put(key, input.get(key))
        put("show_id", show)
        put("request_id", UUID.randomUUID().toString())
    }
}
