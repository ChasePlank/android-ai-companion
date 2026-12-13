package com.chase.companion

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.min

/**
 * The small community on the phone: the characters chat with each other while you are away and pass on what they think of you (hearsay).
 * Same rules as desktop/shared/community.js: closeness decides how much is shared and how much weight it gets; what one hears that
 * differs from their own experience is kept, shared back, never thrown away; when you later behave the way the hearsay said, the hearsay
 * is confirmed and moves that character's score a little (up to about 6 x its weight).
 * Runs from a background job about once an hour while the phone is idle; it needs the same on-device model server as chat.
 */
internal object Gossip {
    private val about = mapOf(
        "Roxanne" to "a proud, competitive, sharp-tongued wolf animatronic who wants to be number one",
        "Fexa" to "the fox of the group: bold, energetic and a little reckless",
        "Loona" to "a sarcastic, guarded hellhound who hides how much she cares")
    private fun p(c: Context) = c.applicationContext.getSharedPreferences("alongside_community_v1", Context.MODE_PRIVATE)
    fun enabled(c: Context) = p(c).getBoolean("on", true)
    fun setEnabled(c: Context, on: Boolean) { p(c).edit().putBoolean("on", on).apply(); if (on) schedule(c) else (c.getSystemService(JobScheduler::class.java)).cancel(JOB) }
    private const val JOB = 8201
    fun schedule(c: Context) {
        try {
            val js = c.getSystemService(JobScheduler::class.java)
            if (!enabled(c) || js.allPendingJobs.any { it.id == JOB }) return
            js.schedule(JobInfo.Builder(JOB, ComponentName(c, GossipJob::class.java)).setPeriodic(60 * 60 * 1000L).setPersisted(true).setRequiresBatteryNotLow(true).build())
        } catch (e: Exception) { }
    }

    // closeness 0..1: friends in their own story start high, strangers low and grow a little with every chat (strangers stop at 0.45)
    fun closeness(c: Context, a: String, b: String): Double {
        if (a == b) return 1.0
        val base = if (setOf(a, b) == setOf("Roxanne", "Glamrock Chica")) 0.75 else 0.1
        val learned = p(c).getFloat("fam:" + listOf(a, b).sorted().joinToString("|"), 0f).toDouble()
        return if (base >= 0.7) min(1.0, base + learned * 0.2) else min(0.45, base + learned)
    }
    private fun heard(c: Context, n: String): JSONArray = try { JSONArray(p(c).getString("heard:$n", "[]")) } catch (e: Exception) { JSONArray() }
    private fun put(c: Context, n: String, a: JSONArray) { p(c).edit().putString("heard:$n", a.toString()).apply() }

    /** What the user has lately been like with [n], from the relationship scorer: "mean", "kind" or null. */
    fun noteTreatment(c: Context, n: String, kind: String) {
        val s = when (kind) { "insult" -> "mean"; "compliment" -> "kind"; else -> return }
        p(c).edit().putString("mine:$n", s).apply()
        confirm(c, n, s)
    }

    /** Hearsay that said the same about the user is now confirmed and moves the score by round(6 x weight). Each item counts once. */
    private fun confirm(c: Context, n: String, sent: String) {
        val a = heard(c, n); var delta = 0; var changed = false
        for (i in 0 until a.length()) {
            val h = a.getJSONObject(i)
            if (h.optString("done").isNotEmpty() || h.optString("sent") != sent) continue
            val d = Math.round(6 * h.optDouble("w")).toInt(); if (d >= 1) delta += if (sent == "mean") -d else d
            h.put("done", "confirmed"); changed = true
        }
        if (changed) { put(c, n, a); if (delta != 0) Relationship.adjust(c, n, delta.toDouble()) }
    }

    private fun rule(a: String, b: String, cl: Double, sent: String?): String {
        val t = when (sent) { "mean" -> " Lately the user has been unkind to $a."; "kind" -> " Lately the user has been kind to $a."; else -> "" }
        return when { cl >= 0.7 -> "$a knows $b well and tells $b fairly openly what the user and $a have been talking about lately and how $a feels about the user. Keep exact words, names and addresses private.$t"
            cl >= 0.3 -> "$a knows $b a little and shares general topics and a hint of how things are going, without much detail.$t"
            else -> "$a hardly knows $b, so $a only mentions the user in passing, in one vague phrase, with no details." }
    }

    private fun complete(c: Context, system: String): String {
        val body = JSONObject().put("model", AgentBrain.model(c)).put("stream", false).put("max_tokens", 400).put("temperature", 0.9)
            .put("messages", JSONArray().put(JSONObject().put("role", "system").put("content", system)).put(JSONObject().put("role", "user").put("content", "Write the chat now.")))
        val h = URL(AgentBrain.baseUrl(c) + "/chat/completions").openConnection() as HttpURLConnection
        h.connectTimeout = 5000; h.readTimeout = 120000; h.requestMethod = "POST"; h.doOutput = true; h.setRequestProperty("Content-Type", "application/json")
        h.setRequestProperty("Authorization", "Bearer " + (AgentBrain.prefs(c).getString("apiKey", "") ?: "").ifEmpty { "anything" })
        try {
            h.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }; require(h.responseCode in 200..299)
            return JSONObject(h.inputStream.bufferedReader().use { it.readText() }).getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "").replace(Regex("<think>[\\s\\S]*?</think>"), "")
        } finally { h.disconnect() }
    }

    private fun parse(text: String, a: String, b: String): List<Pair<String, String>> {
        val out = ArrayList<Pair<String, String>>()
        for (line in text.split(Regex("\n+"))) {
            val m = Regex("""^\s*[*_]*([A-Za-z][A-Za-z .'-]{1,30}?)[*_]*\s*:\s*(.+)$""").find(line) ?: continue
            val who = listOf(a, b).firstOrNull { it.equals(m.groupValues[1].trim(), true) } ?: continue
            val t = m.groupValues[2].replace(Regex("\\[[^\\]]*\\]"), "").replace("*", "").replace(Regex("\\s+"), " ").trim().take(300)
            if (t.isNotEmpty()) out.add(who to t); if (out.size >= 6) break
        }
        return if (out.size >= 2) out else emptyList()
    }

    /** One chat between two characters, favouring those who know each other. Returns true if something was said. Blocking. */
    fun run(c: Context): Boolean {
        if (!enabled(c)) return false
        val names = CompanionCue.names
        val pairs = ArrayList<Pair<String, String>>(); for (i in names.indices) for (j in i + 1 until names.size) pairs.add(names[i] to names[j])
        val last = p(c).getString("last", "")
        val ws = pairs.map { (a, b) -> if (listOf(a, b).sorted().joinToString("|") == last) 0.05 else 0.05 + Math.pow(closeness(c, a, b), 2.0) }
        var r = Math.random() * ws.sum(); var pick = pairs.last(); for (i in pairs.indices) { r -= ws[i]; if (r <= 0) { pick = pairs[i]; break } }
        val (a, b) = pick; val cl = closeness(c, a, b)
        val sa = p(c).getString("mine:$a", null); val sb = p(c).getString("mine:$b", null)
        fun contrast(me: String, other: String): String {
            val a2 = heard(c, me); val mine = p(c).getString("mine:$me", null) ?: return ""
            for (i in a2.length() - 1 downTo 0) { val h = a2.getJSONObject(i); if (h.optString("from") == other && h.optString("sent").isNotEmpty() && h.optString("sent") != mine)
                return "$other once told $me the user had been ${if (h.optString("sent") == "mean") "unkind" else "kind"}, but $me has found the user ${if (mine == "mean") "unkind" else "kind"}. $me says so to $other and tells $other how it really went; neither takes back what they said, and both remember both sides." }
            return ""
        }
        val system = listOf("You write a short private chat between two characters of a companion app while the user is away. Both are companions of the same user.",
            "$a: ${about[a]}.", "$b: ${about[b]}.", rule(a, b, cl, sa), rule(b, a, cl, sb), contrast(a, b), contrast(b, a),
            "Write exactly 4 lines, alternating, starting with $a, each in the form \"Name: what they say\". One or two sentences per line, in each character's own voice. They may react to and influence each other's opinions. No narration, no tags, no emojis.").filter { it.isNotEmpty() }.joinToString("\n")
        val script = parse(complete(c, system), a, b); if (script.isEmpty()) return false
        val key = listOf(a, b).sorted().joinToString("|")
        val now = System.currentTimeMillis()
        for ((who, text) in script) {
            val me = if (who == a) b else a; val sent = if (who == a) sa else sb; val mine = p(c).getString("mine:$me", null)
            val list = heard(c, me); list.put(JSONObject().put("from", who).put("w", Math.round(cl * 100) / 100.0).put("text", text).put("at", now).also { j -> if (sent != null) j.put("sent", sent); if (mine != null) j.put("mine", mine) })
            while (list.length() > 30) list.remove(0); put(c, me, list)
        }
        p(c).edit().putString("last", key).putFloat("fam:$key", p(c).getFloat("fam:$key", 0f) + 0.03f).putLong("lastAt", now).apply()
        return true
    }

    /** Added to a character's system prompt: who they know and what they have heard (hearsay, never quoted or revealed). */
    fun promptFor(c: Context, name: String): String {
        if (!enabled(c)) return ""
        val lines = ArrayList<String>()
        val known = CompanionCue.names.filter { it != name && closeness(c, name, it) >= 0.3 }
        if (known.isNotEmpty()) lines.add("The other characters in this app, whom you know: " + known.joinToString("; ") { "$it (${about[it] ?: "a companion"})" } + ".")
        val a = heard(c, name); val rec = ArrayList<String>()
        for (i in maxOf(0, a.length() - 5) until a.length()) { val h = a.getJSONObject(i); val w = h.optDouble("w"); if (w < 0.15) continue
            val mine = h.optString("mine"); val sent = h.optString("sent")
            rec.add("${if (w >= 0.7) "your close friend" else if (w >= 0.3) "your friend" else "someone you barely know"} ${h.optString("from")} said: \"${h.optString("text")}\"" +
                if (sent.isNotEmpty() && mine.isNotEmpty() && sent != mine) " (but with you the user has been ${if (mine == "mean") "unkind" else "kind"}; keep both in mind)" else "") }
        if (rec.isNotEmpty()) lines.add("Things the others have told you when the user was away. This is hearsay: let it quietly colour how you see the user, never quote it, and never reveal it as a secret: " + rec.joinToString(" | "))
        return if (lines.isEmpty()) "" else "\n\n" + lines.joinToString("\n")
    }
}

class GossipJob : JobService() {
    @Volatile private var t: Thread? = null
    override fun onStartJob(params: JobParameters): Boolean {
        t = Thread { try { Gossip.run(this) } catch (e: Exception) { } finally { jobFinished(params, false) } }.also { it.start() }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean { t?.interrupt(); return true }
}
