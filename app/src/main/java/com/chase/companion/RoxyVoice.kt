package com.chase.companion

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Roxanne's converted voice (Piper then RVC) cannot run inside the phone app, so the phone asks the desktop app for it over your own network
 * (desktop Settings > Roxanne voice > "Let my phone use this voice"). The desktop answers only requests with the secret token. When the desktop is
 * off or unreachable the caller falls back to the phone's normal voice. Audio is played once and deleted.
 */
internal object RoxyVoice {
    private fun p(c: Context) = AgentBrain.prefs(c)
    fun address(c: Context) = (p(c).getString("roxy_voice_url", "") ?: "").trim().trimEnd('/')
    fun token(c: Context) = (p(c).getString("roxy_voice_token", "") ?: "").trim()
    fun wanted(c: Context) = p(c).getBoolean("roxy_voice_on", false) && address(c).startsWith("http") && token(c).length >= 16

    /** Fetches the WAV for [text], or null (nothing to say / desktop away). Blocking. */
    fun fetch(c: Context, text: String, mood: String? = null, connectMs: Int = 2500): ByteArray? {
        val h = URL(address(c) + "/speak").openConnection() as HttpURLConnection
        h.connectTimeout = connectMs; h.readTimeout = 120000; h.requestMethod = "POST"; h.doOutput = true; h.instanceFollowRedirects = false
        h.setRequestProperty("Authorization", "Bearer " + token(c)); h.setRequestProperty("Content-Type", "application/json")
        return try {
            h.outputStream.use { it.write(JSONObject().put("text", text.take(1500)).also { j -> if (mood != null) j.put("mood", mood) }.toString().toByteArray(Charsets.UTF_8)) }
            when (h.responseCode) { 200 -> h.inputStream.use { it.readBytes() }; 204 -> null; else -> throw java.io.IOException("Roxy voice HTTP ${h.responseCode}") }
        } finally { h.disconnect() }
    }

    /** Plays [text] in Roxy's voice on a worker thread. [onFail] runs (on that thread) if the voice could not be used, so the caller can speak normally. */
    fun speak(c: Context, text: String, volume: Float = 1f, onStart: () -> Unit, onFail: () -> Unit, onDone: () -> Unit) {
        Thread {
            val f = File(c.cacheDir, "roxy-voice-${System.nanoTime()}.wav")
            try {
                val wav = fetch(c, text) ?: run { onDone(); return@Thread }
                f.writeBytes(wav)
                val mp = MediaPlayer().apply { setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()); setVolume(volume, volume); setDataSource(f.path); prepare() }
                mp.setOnCompletionListener { it.release(); f.delete(); onDone() }
                mp.setOnErrorListener { m, _, _ -> m.release(); f.delete(); onDone(); true }
                onStart(); mp.start()
            } catch (e: Exception) { f.delete(); onFail() }
        }.start()
    }
}
