package de.tokenet.tosklight.remote

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Only encrypted credentials leave Android Keystore. Run on the serialized storage executor. */
internal class DeskVault(context: Context) {
    private val file = AtomicFile(File(context.noBackupFilesDir, "paired-desk.bin"))
    private val alias = "tosklight.paired-desk"
    private val store get() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun read(): PairedDesk? {
        if (!file.baseFile.exists()) return null
        val encrypted = file.readFully()
        val key = store.getKey(alias, null) as SecretKey
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, encrypted, 0, 12))
        val data = JSONObject(String(cipher.doFinal(encrypted, 12, encrypted.size - 12), Charsets.UTF_8))
        return PairedDesk(
            deskId(data.getString("id")), data.getString("name"),
            DeskEndpoint(data.getString("address"), data.getInt("port")),
            data.getString("fingerprint"), data.getString("token"),
        )
    }

    fun write(desk: PairedDesk) {
        val key = store.getKey(alias, null) as? SecretKey ?: KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore",
        ).run {
            init(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build(),
            )
            generateKey()
        }
        val payload = JSONObject()
            .put("id", desk.id.toString()).put("name", desk.name)
            .put("address", desk.endpoint.address).put("port", desk.endpoint.port)
            .put("fingerprint", desk.fingerprint).put("token", desk.token)
            .toString().toByteArray()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val encrypted = cipher.doFinal(payload)
        require(cipher.iv.size == 12)
        val output = file.startWrite()
        try {
            output.write(cipher.iv)
            output.write(encrypted)
            file.finishWrite(output)
        } catch (e: Exception) {
            file.failWrite(output)
            throw e
        }
    }

    fun erase() {
        store.deleteEntry(alias)
        file.delete()
    }
}
