package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * "Listen to me" on the phone (off by default), the same idea as the desktop: utterances are labelled me / other / unknown, grouped into conversations,
 * and BOTH sides are read so what the user says to someone else is understood. Only short facts about the user are kept; audio, transcripts and the
 * other person's words are thrown away. Mirrors desktop/server/listen.js and desktop/shared/listen.js.
 */
internal object ListenCore {
    private const val GAP_MS = 90_000L; private const val MAX_LINES = 14; private const val MAX_DETAILS = 80
    private const val DIALOGUE = "You read a short transcript of speech picked up near a user's phone. \"Me\" is the user (identified by voice), \"Other\" is a different voice, \"Voice\" means the speaker is unknown. It is often the user talking with another person, on a call or in the room. Use the other side only to understand what the user means (for example Other: \"how is your sister?\" Me: \"she moved to Denver\" means the user has a sister who moved to Denver). List durable facts about the USER and about the people, pets and places in the user's life (names, relationships, work, plans, likes, dislikes, routines). If the other voice is clearly a TV, film, game, music, podcast or video rather than a person talking with the user, ignore that part. Do not record the other person's own private details as facts about the user. Never record passwords, card or ID numbers, addresses, health conditions, or anything about children. Output at most 4 lines, each starting with \"- \" and under 140 characters. If there is nothing worth keeping, output exactly: NONE"
    private val lines = ArrayList<Pair<String, String>>(); private var last = 0L
    private fun p(c: Context) = AgentBrain.prefs(c)
    fun enabled(c: Context) = p(c).getBoolean("listen_enabled", false)
    fun both(c: Context) = p(c).getBoolean("listen_both", true)
    fun threshold(c: Context) = p(c).getFloat("listen_thr", 1f).toDouble()
    fun sttUrl(c: Context) = (p(c).getString("listen_stt", "") ?: "").trim().trimEnd('/').ifEmpty { AgentBrain.baseUrl(c) + "/audio/transcriptions" }
    fun sttModel(c: Context) = (p(c).getString("listen_stt_model", "") ?: "").trim().ifEmpty { "whisper-1" }
    private fun file(c: Context) = File(File(c.filesDir, "listen").apply { mkdirs() }, "details.md")
    fun details(c: Context): String = try { file(c).readText() } catch (e: Exception) { "" }
    fun clearDetails(c: Context) { synchronized(lines) { lines.clear() }; try { file(c).delete() } catch (e: Exception) { } }

    fun prints(c: Context): List<VoicePrint.Print> {
        val a = try { JSONArray(p(c).getString("listen_prints", "[]")) } catch (e: Exception) { JSONArray() }
        return (0 until a.length()).mapNotNull { VoicePrint.fromJson(a.getJSONObject(it)) }
    }
    fun addPrint(c: Context, pr: VoicePrint.Print) { val all = (prints(c) + pr).takeLast(12); p(c).edit().putString("listen_prints", JSONArray(all.map { it.toJson() }).toString()).apply() }
    fun clearPrints(c: Context) { p(c).edit().remove("listen_prints").apply() }
    /** me / other / unknown for one utterance. Matching any one saved recording is enough. */
    fun whoIs(c: Context, pcm: FloatArray): String { val all = prints(c); if (all.isEmpty()) return "unknown"; val t = threshold(c); return if (all.any { VoicePrint.distance(it, pcm) <= t }) "me" else "other" }

    /** The block added to the agent's system prompt. */
    fun promptFor(c: Context): String { val d = details(c).trim(); if (d.isEmpty()) return ""; return "\n\nThings you have picked up about the user from hearing them talk (you were listening because they allowed it). Use them naturally; do not announce that you were listening unless asked:\n" + d.lines().takeLast(30).joinToString("\n") }

    /** Adds one transcribed line. A pause longer than the gap starts a new conversation, and the previous one is read first. Blocking. */
    fun add(c: Context, who: String, text: String) {
        val t = text.trim().take(600); if (t.split(Regex("\\s+")).size < 2) return
        val ready = synchronized(lines) {
            val r: List<Pair<String, String>>? = if (lines.isNotEmpty() && System.currentTimeMillis() - last > GAP_MS) ArrayList(lines).also { lines.clear() } else null
            lines.add(who to t); last = System.currentTimeMillis(); r
        }
        ready?.let { read(c, it) }
        val full = synchronized(lines) { if (lines.size >= MAX_LINES) ArrayList(lines).also { lines.clear() } else null }
        full?.let { read(c, it) }
    }
    /** Reads a conversation that has gone quiet. Call every few seconds from the listening loop. */
    fun idle(c: Context) { val r = synchronized(lines) { if (lines.isNotEmpty() && System.currentTimeMillis() - last > GAP_MS) ArrayList(lines).also { lines.clear() } else null }; r?.let { read(c, it) } }
    fun flushNow(c: Context) { val r = synchronized(lines) { ArrayList(lines).also { lines.clear() } }; if (r.isNotEmpty()) read(c, r) }

    private fun read(c: Context, conv: List<Pair<String, String>>) {
        if (conv.none { it.first != "other" && it.second.split(Regex("\\s+")).size >= 4 }) return // only other voices: nothing about the user
        val label = mapOf("me" to "Me", "other" to "Other")
        val text = conv.joinToString("\n") { (label[it.first] ?: "Voice") + ": " + it.second.replace(Regex("\\s+"), " ") }.takeLast(6000)
        val raw = try { complete(c, DIALOGUE, text) } catch (e: Exception) { return }
        val found = parse(raw); if (found.isEmpty()) return
        val have = details(c).lines().filter { it.isNotBlank() }.toMutableList(); var changed = false
        for (f in found) if (have.none { it.trim().trimStart('-', ' ').equals(f, true) }) { have.add("- $f"); changed = true }
        if (changed) file(c).writeText(have.takeLast(MAX_DETAILS).joinToString("\n") + "\n")
    }
    fun parse(text: String): List<String> {
        val out = ArrayList<String>(); val bad = Regex("\\b(password|passcode|ssn|social security|credit card|\\d{9,})\\b", RegexOption.IGNORE_CASE)
        for (line in text.split(Regex("\\n+"))) {
            val m = Regex("^\\s*[-*•]\\s*(.+)$").find(line) ?: continue; val t = m.groupValues[1].replace(Regex("\\s+"), " ").trim().take(140)
            if (t.length >= 6 && !t.startsWith("none", true) && !bad.containsMatchIn(t) && out.none { it == t }) out.add(t); if (out.size >= 4) break
        }
        return out
    }
    private fun complete(c: Context, system: String, user: String): String {
        val body = JSONObject().put("model", AgentBrain.model(c)).put("stream", false).put("max_tokens", 250).put("temperature", 0.2)
            .put("messages", JSONArray().put(JSONObject().put("role", "system").put("content", system)).put(JSONObject().put("role", "user").put("content", user)))
        val h = URL(AgentBrain.baseUrl(c) + "/chat/completions").openConnection() as HttpURLConnection
        h.connectTimeout = 8000; h.readTimeout = 90000; h.requestMethod = "POST"; h.doOutput = true; h.setRequestProperty("Content-Type", "application/json")
        h.setRequestProperty("Authorization", "Bearer " + (AgentBrain.prefs(c).getString("apiKey", "") ?: "").ifEmpty { "anything" })
        try {
            h.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }; require(h.responseCode in 200..299) { "Model server HTTP ${h.responseCode}" }
            return JSONObject(h.inputStream.bufferedReader().use { it.readText() }).getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "").replace(Regex("<think>[\\s\\S]*?</think>"), "")
        } finally { h.disconnect() }
    }

    /** Sends one utterance (16 kHz mono) to an OpenAI-style /audio/transcriptions server and returns the text. Blocking. */
    fun transcribe(c: Context, pcm: FloatArray): String {
        val wav = wav(pcm); val boundary = "----roxy" + System.nanoTime()
        val h = URL(sttUrl(c)).openConnection() as HttpURLConnection
        h.connectTimeout = 8000; h.readTimeout = 60000; h.requestMethod = "POST"; h.doOutput = true; h.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
        h.setRequestProperty("Authorization", "Bearer " + (AgentBrain.prefs(c).getString("apiKey", "") ?: "").ifEmpty { "anything" })
        try {
            h.outputStream.use { o ->
                o.write(("--$boundary\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n${sttModel(c)}\r\n--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.wav\"\r\nContent-Type: audio/wav\r\n\r\n").toByteArray())
                o.write(wav); o.write("\r\n--$boundary--\r\n".toByteArray())
            }
            require(h.responseCode in 200..299) { "Speech-to-text server HTTP ${h.responseCode}" }
            return JSONObject(h.inputStream.bufferedReader().use { it.readText() }).optString("text", "").trim()
        } finally { h.disconnect() }
    }
    private fun wav(pcm: FloatArray): ByteArray {
        val n = pcm.size * 2; val b = java.nio.ByteBuffer.allocate(44 + n).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        b.put("RIFF".toByteArray()).putInt(36 + n).put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1).putInt(VoicePrint.RATE).putInt(VoicePrint.RATE * 2).putShort(2).putShort(16).put("data".toByteArray()).putInt(n)
        for (v in pcm) b.putShort((v.coerceIn(-1f, 1f) * 32767).toInt().toShort())
        return b.array()
    }
}
