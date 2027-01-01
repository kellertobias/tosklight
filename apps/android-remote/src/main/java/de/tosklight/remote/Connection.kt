package de.tosklight.remote

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * One paired desk per installation. UI actions run on the main thread. A frame belongs to
 * exactly one WebSocket. Acknowledgements expire on that socket and never become retries.
 */
class Connection(context: Context) {
    var snapshot by mutableStateOf<JSONObject?>(null)
        private set
    internal var edits by mutableStateOf(PatchEdits())
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var pairing by mutableStateOf(false)
        private set
    private var restoring by mutableStateOf(true)
    private var desk by mutableStateOf<PairedDesk?>(null)
    private var discovered by mutableStateOf<List<NearbyDesk>>(emptyList())
    private var revoked by mutableStateOf(false)
    val paired get() = desk != null
    val canRetry get() = paired && !revoked && !closed && snapshot == null
    val nearby get() = discovered.map { it.name }
    val deskName get() = snapshot?.optString("desk_name")?.takeIf { it.isNotBlank() } ?: match()?.name ?: desk?.name ?: "No desk"
    val status get() = when {
        restoring -> "Reading saved connection…"
        pairing -> "Pairing…"
        !paired -> "Not paired"
        revoked -> "Access revoked"
        snapshot == null -> "Connecting…"
        snapshot?.optBoolean("locked") == true -> "Desk locked"
        snapshot?.optBoolean("preload") == true -> "Preload"
        else -> "Connected"
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val vault = DeskVault(context.applicationContext)
    private val discovery = DeskDiscovery(context.applicationContext, ::found)
    private var active = false
    private var closed = false
    private var client: OkHttpClient? = null
    private var socket: WebSocket? = null
    private var trying: DeskEndpoint? = null
    private var failures = 0
    private val pending = linkedMapOf<String, Long>()
    private var notice: String? = null

    init {
        worker.execute {
            val result = runCatching { vault.read()?.let { it to deskTransport(it.fingerprint) } }
            main.post {
                if (closed) return@post
                restoring = false
                result.onFailure { error = "Couldn’t open the saved connection. Pair this phone again." }
                    .getOrNull()?.let { (saved, transport) ->
                        desk = saved
                        client = transport
                        connect()
                    }
            }
        }
    }

    fun resume() {
        if (closed || active) return
        active = true
        failures = 0
        discovery.start()
        connect()
    }

    fun pause() {
        active = false
        discovery.stop()
        discovered = emptyList()
        disconnect()
    }

    fun close() {
        closed = true
        pause()
        worker.shutdown()
    }

    fun clearError() { error = null }

    fun retry() {
        if (revoked) {
            error = "Forget this desk and scan a new code."
            return
        }
        clearError()
        failures = 0
        disconnect()
        connect()
    }

    // Activity result callbacks from an external QR scanner may arrive before resume().
    // Allow redemption to finish, but never start a live socket in the background.
    fun pair(code: String, name: String) {
        if (paired || pairing || closed) return
        if (restoring) {
            error = "Reading saved connection. Please scan again in a moment."
            return
        }
        val invite = runCatching { PairCode.parse(code) }.getOrNull()
        if (invite == null) {
            error = "Scan the pairing code in Show → Connect Remote."
            return
        }
        clearError()
        pairing = true
        val candidate = discovered.firstOrNull { it.id == invite.id }
        worker.execute {
            val result = runCatching {
                val transport = deskTransport(invite.fingerprint)
                val saved = redeem(transport, invite, name, candidate)
                try {
                    vault.write(saved)
                } catch (_: Exception) {
                    throw PairingProblem("Couldn’t save access on this phone. Revoke it in Show and pair again.")
                }
                saved to transport
            }
            main.post {
                if (closed) return@post
                pairing = false
                result.onSuccess { (saved, transport) ->
                    desk = saved
                    client = transport
                    failures = 0
                    connect()
                }.onFailure {
                    error = (it as? PairingProblem)?.message ?: "Pairing failed. Check the desk and scan a new code."
                }
            }
        }
    }

    fun forget() {
        if (!paired || closed) return
        disconnect()
        val pool = client?.connectionPool
        client = null
        desk = null
        revoked = false
        clearError()
        worker.execute {
            // Evicting a pooled TLS connection can write a close alert to the network.
            // A cleanup error must not prevent removal of the saved credential.
            runCatching { pool?.evictAll() }
            runCatching { vault.erase() }.onFailure {
                main.post { error = "Couldn’t remove the saved connection. Revoke access on the desk." }
            }
        }
    }

    private fun match() = discovered.firstOrNull { it.id == desk?.id }

    private fun found(list: List<NearbyDesk>) {
        val old = match()?.endpoints.orEmpty()
        discovered = list
        if (!active || snapshot != null || revoked) return
        val fresh = match()?.endpoints?.firstOrNull() ?: return
        // Give the saved address its first attempt. Discovery can report a
        // different interface on the same desk before the handshake finishes.
        if (trying == null && fresh !in old) connect(fresh)
    }

    private val reconnect = Runnable { connect() }
    private val watchdog = object : Runnable {
        override fun run() {
            if (socket == null) return
            val oldest = pending.values.firstOrNull()
            if (snapshot == null || (oldest != null && SystemClock.elapsedRealtime() - oldest >= 4000)) {
                failed()
            } else {
                main.postDelayed(this, 1000)
            }
        }
    }

    private fun disconnect() {
        main.removeCallbacks(reconnect)
        main.removeCallbacks(watchdog)
        // Detach immediately so stale callbacks cannot affect a new connection.
        val previous = socket
        socket = null
        if (previous != null) worker.execute { runCatching { previous.cancel() } }
        snapshot = null
        edits = PatchEdits()
        trying = null
        if (pending.isNotEmpty()) {
            error = "Connection lost. Check the desk before repeating an action."
            pending.clear()
        }
    }

    private fun failed(denied: Boolean = false) {
        disconnect()
        if (denied) {
            revoked = true
            error = "Access was revoked. Forget this desk and pair again."
            return
        }
        failures++
        if (failures >= 2 && error == null) {
            notice = "Desk unreachable. Check Wi-Fi and open Control."
            error = notice
        }
        val delay = longArrayOf(160, 350, 750, 1500, 3000)
        main.postDelayed(reconnect, delay[(failures - 1).coerceIn(delay.indices)])
    }

    private fun connect(preferred: DeskEndpoint? = null) {
        val saved = desk ?: return
        val transport = client ?: return
        if (!active || revoked) return
        disconnect()
        val options = (listOf(saved.endpoint) + match()?.endpoints.orEmpty()).distinct()
        val endpoint = preferred ?: options[failures % options.size]
        trying = endpoint
        val request = Request.Builder().url(endpoint.liveUrl)
            .header("Authorization", "Bearer " + saved.token).build()
        socket = transport.newWebSocket(request, Listener(endpoint))
        main.postDelayed(watchdog, 2500)
    }

    private inner class Listener(private val endpoint: DeskEndpoint) : WebSocketListener() {
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            main.post {
                if (socket === webSocket) failed(response?.code == 401 || response?.code == 403)
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            main.post { if (socket === webSocket) failed() }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            // OkHttp calls this on its reader thread and preserves order within the socket.
            val frame = runCatching { JSONObject(text) }.getOrNull()
            main.post {
                if (socket !== webSocket) return@post
                runCatching { receive(endpoint, requireNotNull(frame)) }.onFailure { failed() }
            }
        }
    }

    private fun receive(endpoint: DeskEndpoint, frame: JSONObject) {
        when (frame.getString("type")) {
            "snapshot", "state" -> {
                val first = snapshot == null
                if (snapshot?.optString("show_id") != frame.optString("show_id")) edits = PatchEdits()
                snapshot = applyControl(snapshot, frame)
                if (first) {
                    failures = 0
                    if (notice == error) clearError()
                    notice = null
                    remember(endpoint)
                }
            }
            "result" -> {
                val requestId = frame.getString("request_id")
                pending.remove(requestId)
                edits = edits.resolve(requestId, frame.optBoolean("ok"))
                if (!frame.optBoolean("ok")) error = frame.optString("error", "The desk declined this action.")
            }
            "error" -> {
                notice = frame.optString("error", "Check the desk and try again.")
                error = notice
                failed()
            }
        }
    }

    // Only trust a changed address after the pinned desk has authenticated this phone.
    private fun remember(endpoint: DeskEndpoint) {
        val old = desk ?: return
        if (old.endpoint == endpoint && old.name == deskName) return
        val current = PairedDesk(old.id, deskName, endpoint, old.fingerprint, old.token)
        desk = current
        worker.execute {
            runCatching { vault.write(current) }.onFailure {
                main.post {
                    if (desk === current) error = "Connected, but couldn’t save the new address."
                }
            }
        }
    }

    internal fun moveAddress(change: AddressChange) = send(change.action(), change)

    internal fun send(action: JSONObject, address: AddressChange? = null) {
        val live = socket
        val state = snapshot
        // A burst of fader changes may fill the window between press and release.
        // Always let a held button up on its original connection.
        val release = action.optString("type") == "playback_button" && !action.optBoolean("pressed", true)
        if (!active || live == null || state == null || (pending.size >= 64 && !release)) {
            error = "Desk unavailable or busy. Check the desk before continuing."
            return
        }
        if (address != null && (edits.pending != null || !address.edit.matches(state))) {
            error = "The patch changed or is busy. Check the live address and try again."
            return
        }
        val frame = try {
            liveAction(state, action)
        } catch (e: IllegalArgumentException) {
            error = e.message
            return
        }
        val payload = frame.toString()
        if (payload.toByteArray().size > 32 * 1024) {
            error = "The action is too large. Shorten it and try again."
            return
        }
        clearError()
        if (address != null) edits = edits.begin(frame.getString("request_id"), address)
        pending[frame.getString("request_id")] = SystemClock.elapsedRealtime()
        if (!live.send(payload)) failed()
    }
}
