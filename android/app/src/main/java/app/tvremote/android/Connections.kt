package app.tvremote.android

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.net.URI
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal fun privateAddress(value: String): Boolean {
    val parts = value.split('.')
    if (parts.size != 4 || parts.any { !it.matches(Regex("0|[1-9][0-9]{0,2}")) }) return false
    val (a, b, c, d) = parts.map(String::toInt)
    return b <= 255 && c <= 255 && d in 1..254 &&
        (a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168))
}

internal fun normalizeMac(value: String): String? {
    val mac = value.trim().replace('-', ':').uppercase()
    return mac.takeIf {
        it.isEmpty() || (it.matches(Regex("([0-9A-F]{2}:){5}[0-9A-F]{2}")) &&
            it != "00:00:00:00:00:00" && (it.take(2).toInt(16) and 1) == 0)
    }
}

internal data class TvProfile(val address: String, val name: String, val mac: String = "", val brand: String = "samsung")
internal data class Pairing(val certificate: String, val token: String)
internal fun sharedVideo(text: String?): String? {
    val url = Regex("https://[^\\s<>\"]{1,4088}").find(text.orEmpty().take(12000))?.value ?: return null
    val uri = runCatching { URI(url) }.getOrNull() ?: return null
    val host = uri.host ?: return null
    if (uri.userInfo != null || uri.port != -1 || !host.contains('.') || host.matches(Regex("[0-9.]+")) ||
        listOf(".local", ".localhost", ".lan", ".internal").any { host.endsWith(it, true) }) return null
    return url.substringBefore('#')
}

internal class ConnectionStore(context: Context) {
    val prefs: SharedPreferences = context.getSharedPreferences("tv-remote", Context.MODE_PRIVATE)
    val profile: TvProfile? get() {
        val address = prefs.getString("address", "").orEmpty()
        return if (privateAddress(address)) TvProfile(address, prefs.getString("name", "Samsung TV").orEmpty(),
            prefs.getString("mac", "").orEmpty(), if (prefs.getString("brand", "samsung") == "lg") "lg" else "samsung") else null
    }
    fun saveProfile(profile: TvProfile) {
        prefs.edit().putString("address", profile.address).putString("name", profile.name)
            .putString("mac", profile.mac).putString("brand", profile.brand).apply()
    }
    fun lgPairing(address: String): Pairing? {
        val token = readSecret("lg-token:$address") ?: return null
        return Pairing(prefs.getString("lg-certificate:$address", "").orEmpty(), token)
    }
    fun lgPort(address: String) = if (prefs.getInt("lg-port:$address", 3001) == 3000) 3000 else 3001
    fun saveLgPairing(address: String, pairing: Pairing, port: Int) {
        prefs.edit().putString("lg-certificate:$address", pairing.certificate)
            .putString("lg-token:$address", encrypt(pairing.token)).putInt("lg-port:$address", port).apply()
    }
    fun forgetLgPairing(address: String) {
        prefs.edit().remove("lg-certificate:$address").remove("lg-token:$address").remove("lg-port:$address").apply()
    }
    fun pairing(address: String): Pairing? {
        val certificate = prefs.getString("certificate:$address", null) ?: return null
        val token = readSecret("token:$address") ?: return null
        return Pairing(certificate, token)
    }
    fun savePairing(address: String, pairing: Pairing) {
        prefs.edit().putString("certificate:$address", pairing.certificate)
            .putString("token:$address", encrypt(pairing.token)).apply()
    }
    fun forgetPairing(address: String) {
        prefs.edit().remove("certificate:$address").remove("token:$address").apply()
    }
    fun subtitleKey(): String? = readSecret("wyzie-key")
    fun youtubeDeviceId(): String {
        prefs.getString("youtube-device-id", null)?.let { saved ->
            if (runCatching { java.util.UUID.fromString(saved).toString() == saved }.getOrDefault(false)) return saved
        }
        return java.util.UUID.randomUUID().toString().also { prefs.edit().putString("youtube-device-id", it).apply() }
    }
    fun youtubeScreen(address: String): String? = readSecret("youtube-screen:$address")
    fun saveYoutubeScreen(address: String, screen: String) {
        prefs.edit().putString("youtube-screen:$address", encrypt(screen)).apply()
    }
    fun forgetYoutubeScreen(address: String) {
        prefs.edit().remove("youtube-screen:$address").apply()
    }
    fun saveSubtitleKey(value: String) {
        val edit = prefs.edit()
        if (value.isBlank()) edit.remove("wyzie-key") else edit.putString("wyzie-key", encrypt(value))
        edit.apply()
    }

    private fun secretKey(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey("tv-remote-connections", null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder("tv-remote-connections", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }
    private fun encrypt(text: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey())
        return Base64.encodeToString(cipher.iv + cipher.doFinal(text.toByteArray()), Base64.NO_WRAP)
    }
    private fun readSecret(name: String): String? = runCatching {
        val value = prefs.getString(name, null) ?: return null
        val bytes = Base64.decode(value, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        cipher.doFinal(bytes.copyOfRange(12, bytes.size)).decodeToString()
    }.getOrNull()
}
