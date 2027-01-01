package de.tokenet.tosklight.remote

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.UUID

internal data class NearbyDesk(
    val id: UUID,
    val name: String,
    val endpoints: List<DeskEndpoint>,
)

@Suppress("DEPRECATION")
private fun NsdServiceInfo.toDesk(): NearbyDesk? {
    fun field(key: String) = attributes[key]?.toString(Charsets.UTF_8)
    if (field("role") != "desk") return null
    val id = deskId(field("desk_id") ?: return null)
    val addresses = if (Build.VERSION.SDK_INT >= 34) hostAddresses else listOfNotNull(host)
    val endpoints = addresses.mapNotNull { it.hostAddress }.filter(::isDeskAddress)
        .distinct().map { DeskEndpoint(it, remotePort(port)) }
    if (endpoints.isEmpty()) return null
    return NearbyDesk(id, field("name")?.ifBlank { null } ?: "Control", endpoints)
}

/** The pre-34 NSD implementation permits just one resolve at a time. */
internal class DeskDiscovery(
    context: Context,
    private val changed: (List<NearbyDesk>) -> Unit,
) {
    private val manager = context.getSystemService(NsdManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var browser: Browser? = null

    fun start() {
        if (manager == null || browser != null) return
        val next = Browser()
        browser = next
        // Pairing from the QR's addresses also works on networks without multicast.
        runCatching { manager.discoverServices("_tosklight._tcp.", NsdManager.PROTOCOL_DNS_SD, next) }
            .onFailure { browser = null }
    }

    fun stop() {
        val old = browser ?: return
        browser = null
        runCatching { manager?.stopServiceDiscovery(old) }
    }

    private inner class Browser : NsdManager.DiscoveryListener {
        private val waiting = linkedMapOf<String, NsdServiceInfo>()
        private val resolved = mutableMapOf<String, NearbyDesk>()
        private var resolving: NsdServiceInfo? = null

        private fun update(action: () -> Unit) {
            main.post { if (browser === this) action() }
        }

        override fun onDiscoveryStarted(type: String) = Unit
        override fun onDiscoveryStopped(type: String) = Unit
        override fun onStartDiscoveryFailed(type: String, code: Int) = update { stop() }
        override fun onStopDiscoveryFailed(type: String, code: Int) = Unit

        override fun onServiceFound(service: NsdServiceInfo) = update {
            waiting[service.serviceName] = service
            resolveNext()
        }

        override fun onServiceLost(service: NsdServiceInfo) = update {
            waiting.remove(service.serviceName)
            resolved.remove(service.serviceName)
            publish()
        }

        private fun publish() {
            changed(resolved.values.groupBy { it.id }.values.map { group ->
                group.first().copy(endpoints = group.flatMap { it.endpoints }.distinct())
            }.sortedBy { it.name })
        }

        @Suppress("DEPRECATION")
        private fun resolveNext() {
            if (resolving != null || manager == null) return
            val next = waiting.values.firstOrNull() ?: return
            resolving = next
            fun complete(desk: NearbyDesk?) = update {
                resolving = null
                if (waiting[next.serviceName] === next) {
                    waiting.remove(next.serviceName)
                    if (desk != null) {
                        resolved[next.serviceName] = desk
                        publish()
                    }
                }
                resolveNext()
            }
            runCatching {
                manager.resolveService(next, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(info: NsdServiceInfo, code: Int) = complete(null)
                    override fun onServiceResolved(info: NsdServiceInfo) = complete(
                        runCatching { info.toDesk() }.getOrNull(),
                    )
                })
            }.onFailure { complete(null) }
        }
    }
}
