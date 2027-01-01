package de.tokenet.tosklight.remote

import okhttp3.ConnectionSpec
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.TlsVersion
import org.json.JSONObject
import java.io.IOException
import java.net.Proxy
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

/**
 * Control creates one self-signed certificate per installation. The scanned
 * SHA-256 digest of the *whole leaf* authenticates it even after a DHCP change.
 */
internal class DeskPin(fingerprint: String) : X509TrustManager {
    private val expected = fingerprint.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    fun matches(leaf: X509Certificate): Boolean =
        MessageDigest.isEqual(expected, MessageDigest.getInstance("SHA-256").digest(leaf.encoded))

    override fun checkServerTrusted(chain: Array<out X509Certificate>, authType: String) {
        if (chain.isEmpty() || !matches(chain[0])) throw CertificateException("Desk identity changed")
        chain[0].checkValidity()
    }

    override fun checkClientTrusted(chain: Array<out X509Certificate>, authType: String) {
        throw CertificateException("No client certificates accepted")
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

internal fun deskTransport(fingerprint: String): OkHttpClient {
    val pin = DeskPin(fingerprint)
    val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf(pin), null) }
    val tls = ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS).tlsVersions(TlsVersion.TLS_1_3).build()
    return OkHttpClient.Builder()
        .sslSocketFactory(context.socketFactory, pin)
        .connectionSpecs(listOf(tls))
        .hostnameVerifier { host, session ->
            isDeskAddress(host) && (session.peerCertificates.firstOrNull() as? X509Certificate)
                ?.let(pin::matches) == true
        }
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(3, TimeUnit.SECONDS)
        .writeTimeout(3, TimeUnit.SECONDS)
        .pingInterval(2, TimeUnit.SECONDS)
        .build()
}

internal class PairingProblem(message: String) : IOException(message)

internal fun redeem(
    client: OkHttpClient,
    code: PairCode,
    name: String,
    nearby: NearbyDesk?,
): PairedDesk {
    // All interfaces share a request identity in case the first response was lost.
    val body = code.request(name).toRequestBody("application/json".toMediaType())
    val match = nearby?.takeIf { it.id == code.id }
    val candidates = match?.endpoints.orEmpty().map { it.copy(port = code.endpoints.first().port) } + code.endpoints
    for (endpoint in candidates.distinct()) {
        val request = Request.Builder().url(endpoint.pairUrl).post(body).build()
        try {
            client.newCall(request).apply { timeout().timeout(3, TimeUnit.SECONDS) }.execute().use { reply ->
                if (!reply.isSuccessful) throw PairingProblem(
                    if (reply.code == 403) "Unlock the desk before pairing."
                    else "Check the desk and scan a new code in Show → Connect Remote."
                )
                val payload = reply.peekBody(4096).string()
                val json = JSONObject(payload)
                require(deskId(json.getString("desk_id")) == code.id)
                return PairedDesk(
                    code.id, match?.name ?: endpoint.address, endpoint,
                    code.fingerprint, json.getString("token"),
                )
            }
        } catch (problem: PairingProblem) {
            throw problem
        } catch (_: IOException) {
            if (Thread.currentThread().isInterrupted) break
        }
    }
    throw PairingProblem("Desk unreachable. Check Wi-Fi and scan the code on the intended desk.")
}
