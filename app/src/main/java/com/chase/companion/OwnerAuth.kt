package com.chase.companion
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * GitHub sign-in (Device Flow). Anyone can sign in and works in their own account; only OWNER gets Roxanne's private files and the
 * owner's memory repo. The token is encrypted with an Android Keystore key and never leaves the phone except to api.github.com.
 * CLIENT_ID is the public Client ID of the GitHub OAuth App (Device Flow enabled), shared with the desktop app. It is not a secret.
 */
internal object OwnerAuth {
    const val OWNER = "ChasePlank"
    const val CLIENT_ID = "Ov23li2Dq51mPcFQtIDf"
    private const val SCOPES = "repo read:user"
    private const val REPO = "ChasePlank/roxanne-memory"
    private const val ALIAS = "owner_auth_key"
    class Device(val userCode: String, val uri: String, val deviceCode: String, val interval: Int, val expiresAt: Long)

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("owner_auth", Context.MODE_PRIVATE)
    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
        }.generateKey()
    }
    private fun seal(t: String): String { val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key()); return Base64.encodeToString(c.iv + c.doFinal(t.toByteArray()), Base64.NO_WRAP) }
    private fun open(s: String): String? = try { val b = Base64.decode(s, Base64.NO_WRAP); val c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b, 0, 12)); String(c.doFinal(b, 12, b.size - 12)) } catch (e: Exception) { null }

    fun configured() = CLIENT_ID.isNotEmpty()
    fun token(c: Context): String? = prefs(c).getString("tok", null)?.let { open(it) }?.ifEmpty { null }
    fun login(c: Context): String? = if (token(c) != null) prefs(c).getString("login", null) else null
    fun signedIn(c: Context) = login(c) != null
    fun isOwner(c: Context) = login(c)?.equals(OWNER, ignoreCase = true) == true
    /** Token for Roxanne's private memory repo: only ever the owner's. */
    fun ownerToken(c: Context): String? = if (isOwner(c)) token(c) else null

    private fun post(url: String, body: JSONObject): JSONObject {
        val h = URL(url).openConnection() as HttpURLConnection
        try { h.connectTimeout = 10000; h.readTimeout = 15000; h.requestMethod = "POST"; h.doOutput = true; h.instanceFollowRedirects = false
            h.setRequestProperty("Accept", "application/json"); h.setRequestProperty("Content-Type", "application/json"); h.setRequestProperty("User-Agent", "roxanne-companion")
            h.outputStream.use { it.write(body.toString().toByteArray()) }
            val s = (if (h.responseCode in 200..299) h.inputStream else h.errorStream)?.bufferedReader()?.use { it.readText() } ?: "{}"
            return JSONObject(s.ifEmpty { "{}" }) } finally { h.disconnect() }
    }
    /** Returns the login, null when GitHub rejects the token (401/403); throws on network errors. */
    private fun who(t: String): String? {
        val h = URL("https://api.github.com/user").openConnection() as HttpURLConnection
        try { h.connectTimeout = 10000; h.readTimeout = 15000; h.setRequestProperty("Authorization", "Bearer $t"); h.setRequestProperty("Accept", "application/vnd.github+json"); h.setRequestProperty("User-Agent", "roxanne-companion")
            if (h.responseCode == 401 || h.responseCode == 403) return null
            if (h.responseCode != 200) throw java.io.IOException("GitHub returned ${h.responseCode}")
            return JSONObject(h.inputStream.bufferedReader().use { it.readText() }).getString("login") } finally { h.disconnect() }
    }

    /** Step 1 (background thread): ask GitHub for a code the user types on github.com. */
    fun start(): Device {
        check(configured()) { "Sign-in is not set up in this build (no GitHub OAuth Client ID)." }
        val j = post("https://github.com/login/device/code", JSONObject().put("client_id", CLIENT_ID).put("scope", SCOPES))
        if (!j.has("device_code")) throw java.io.IOException(if (j.optString("error") == "device_flow_disabled") "GitHub sign-in is switched off for this app. In the GitHub OAuth App settings, tick Enable Device Flow and save." else j.optString("error_description", j.optString("error", "GitHub refused the request")))
        return Device(j.getString("user_code"), j.getString("verification_uri"), j.getString("device_code"), j.optInt("interval", 5), System.currentTimeMillis() + j.optInt("expires_in", 900) * 1000L)
    }
    /** Step 2 (background thread): waits for approval. Returns the login, or throws with a readable reason. */
    fun await(c: Context, d: Device): String {
        var wait = d.interval * 1000L
        while (System.currentTimeMillis() < d.expiresAt) {
            Thread.sleep(wait)
            val j = post("https://github.com/login/oauth/access_token", JSONObject().put("client_id", CLIENT_ID).put("device_code", d.deviceCode).put("grant_type", "urn:ietf:params:oauth:grant-type:device_code"))
            when (j.optString("error")) {
                "authorization_pending" -> {}
                "slow_down" -> wait += 5000
                "access_denied" -> throw java.io.IOException("Sign-in was cancelled.")
                "expired_token" -> throw java.io.IOException("The code expired. Try again.")
                "" -> { val t = j.getString("access_token"); val login = who(t) ?: throw java.io.IOException("GitHub did not accept the new sign-in")
                    prefs(c).edit().putString("tok", seal(t)).putString("login", login).apply(); refresh(c); return login }
                else -> throw java.io.IOException(j.optString("error_description", j.optString("error")))
            }
        }
        throw java.io.IOException("The code expired. Try again.")
    }
    /** Forgets the sign-in but leaves her memory files in place (used by the full reset). */
    fun disconnect(c: Context) { prefs(c).edit().clear().apply() }
    /** Signs out and removes Roxanne's private files from this phone. */
    fun signOut(c: Context) {
        prefs(c).edit().clear().apply()
        for (n in listOf("persona.md", "memory.md", "memory.dirty")) File(c.applicationContext.filesDir, "letta/$n").delete()
    }
    /** Background thread: re-check the saved sign-in (offline keeps it), then fetch the owner's files if missing. Never throws. */
    fun refresh(c: Context) { try {
        val app = c.applicationContext; val t = token(app) ?: return
        try { val l = who(t); if (l == null) { signOut(app); return }; if (!l.equals(prefs(app).getString("login", ""), true)) prefs(app).edit().putString("login", l).apply() } catch (e: java.io.IOException) { }
        if (isOwner(app)) fetchOwnerFiles(app, t)
    } catch (e: Exception) { } }

    private fun fetch(t: String, path: String): String? {
        val h = URL("https://api.github.com/repos/$REPO/contents/$path").openConnection() as HttpURLConnection
        return try { h.connectTimeout = 10000; h.readTimeout = 15000; h.instanceFollowRedirects = false
            h.setRequestProperty("Authorization", "Bearer $t"); h.setRequestProperty("Accept", "application/vnd.github+json"); h.setRequestProperty("User-Agent", "roxanne-companion")
            if (h.responseCode != 200) null else String(Base64.decode(JSONObject(h.inputStream.bufferedReader().use { it.readText() }).getString("content").replace("\n", ""), Base64.DEFAULT), Charsets.UTF_8) } finally { h.disconnect() }
    }
    private fun fetchOwnerFiles(c: Context, t: String) {
        val dir = File(c.filesDir, "letta").apply { mkdirs() }
        val want = mapOf("persona.md" to listOf("persona.md", ".github/workflows/persona.md"), "memory.md" to listOf("memory.md", "human.md", ".github/workflows/human.md"))
        for ((name, paths) in want) {
            val f = File(dir, name); if (f.isFile) continue
            for (p in paths) { val text = fetch(t, p); if (text != null) { f.writeText(text); break } }
        }
    }
}
