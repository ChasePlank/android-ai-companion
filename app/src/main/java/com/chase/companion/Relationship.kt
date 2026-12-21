package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/** Per-character relationship scoring. Same rules as the desktop app (desktop/shared/relationship.js):
 *  neutral +1; compliments +5 then -2 per repeat of the same type (no floor) and back to +5 after 10 minutes unused;
 *  insults -10, -12, -14...; a clarified (not denied) insult is reversed and the message is then scored on its own;
 *  at Hate negatives double and positives halve until the score is back at 100. Level names are shown only in
 *  level-change messages. */
internal object Relationship {
    val levels = listOf("Hate" to 0, "Dislike" to 50, "Acquaintance" to 100, "Teammate" to 200, "Friend" to 300, "Trusted Companion" to 400, "Close Friend" to 500, "Best Friend" to 600, "Confidant" to 700, "Partner" to 800, "Sweetheart" to 900, "Lover" to 1000)
    const val START = 100.0
    const val MAX = 1099.0
    private const val WINDOW = 10 * 60 * 1000L
    fun levelIndex(score: Double): Int { var i = 0; levels.forEachIndexed { k, l -> if (score >= l.second) i = k }; return i }
    fun isLover(score: Double) = score >= 1000.0 && score <= MAX

    private val compliments = linkedMapOf(
        "beauty" to listOf("beautiful", "pretty", "gorgeous", "stunning", "lovely", "attractive", "cute", "handsome", "good looking", "good-looking", "elegant", "hot"),
        "smart" to listOf("smart", "clever", "intelligent", "brilliant", "genius", "wise", "sharp"),
        "strong" to listOf("strong", "powerful", "tough", "brave", "fearless", "confident", "badass"),
        "funny" to listOf("funny", "hilarious", "witty", "amusing"),
        "kind" to listOf("kind", "sweet", "caring", "thoughtful", "generous", "nice", "wonderful"),
        "talent" to listOf("talented", "amazing", "awesome", "incredible", "impressive", "great at", "good at", "the best", "fantastic", "perfect"))
    private val insults = listOf("stupid", "idiot", "ugly", "dumb", "worthless", "useless", "pathetic", "loser", "moron", "trash", "disgusting", "annoying", "hate you", "shut up", "shut your", "fat", "creep", "garbage", "terrible", "awful", "bitch", "bastard", "jerk", "freak", "boring", "you suck", "go away")
    private val negated = Regex("""(?:\b(?:not|never|no)|n't)\s+(?:\w+\s+){0,2}$""")
    private val clarify = Regex("""\b(i meant|what i meant|i was (just )?(joking|teasing|kidding|talking about|referring to|saying)|didn'?t mean (it|that) (as|like|in)|did not mean (it|that) (as|like|in)|(wasn'?t|was not|isn'?t|is not) (meant|an insult|supposed to be an insult)|not meant (as|to be) an? insult|in a good way|as a joke|just kidding|jk|affectionately|playfully)\b""")
    private val denial = Regex("""\b(never said|didn'?t say|did not say|i said no such|that'?s not true|no i didn'?t|you'?re lying|i didn'?t do)\b""")

    private fun hit(text: String, list: List<String>): String? = list.firstOrNull { w ->
        Regex("(^|[^a-z])" + w.replace("-", "[- ]") + "(?![a-z])").findAll(text).any { m ->
            val at = m.range.first + m.groupValues[1].length
            !negated.containsMatchIn(text.substring(maxOf(0, at - 24), at))
        }
    }

    class Result(val kind: String, val delta: Double, val messages: List<String>)
    private class State(var score: Double = START, val reached: MutableList<String> = mutableListOf(), val comp: MutableMap<String, Pair<Int, Long>> = mutableMapOf(),
                        var insultN: Int = 0, var insultLast: Long = 0, var pending: DoubleArray? = null, var recovering: Boolean = false)

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("alongside_relationship_v1", Context.MODE_PRIVATE)
    private fun load(c: Context, name: String): State {
        val s = State(); val j = try { JSONObject(prefs(c).getString("state:$name", "{}") ?: "{}") } catch (e: Exception) { JSONObject() }
        s.score = j.optDouble("score", START); s.recovering = j.optBoolean("recovering", false); s.insultN = j.optInt("insultN", 0); s.insultLast = j.optLong("insultLast", 0)
        j.optJSONArray("reached")?.let { for (i in 0 until it.length()) s.reached.add(it.getString(i)) }
        j.optJSONObject("comp")?.let { o -> o.keys().forEach { k -> val a = o.getJSONArray(k); s.comp[k] = a.getInt(0) to a.getLong(1) } }
        j.optJSONArray("pending")?.let { s.pending = DoubleArray(4) { i -> it.getDouble(i) } }
        return s
    }
    private fun save(c: Context, name: String, s: State) {
        val j = JSONObject().put("score", s.score).put("recovering", s.recovering).put("insultN", s.insultN).put("insultLast", s.insultLast).put("reached", JSONArray(s.reached))
        val o = JSONObject(); s.comp.forEach { (k, v) -> o.put(k, JSONArray().put(v.first).put(v.second)) }; j.put("comp", o)
        s.pending?.let { p -> j.put("pending", JSONArray().apply { p.forEach { put(it) } }) }
        prefs(c).edit().putString("state:$name", j.toString()).apply()
    }
    fun realScore(c: Context, name: String) = load(c, name).score
    /** A developer test level wins over the real score only while developer mode is on and the override is switched on. */
    fun effective(c: Context, name: String): Double = DevMode.overrideScore(c, name) ?: realScore(c, name)

    private fun apply(s: State, raw: Double): Double {
        val d = if (s.recovering) (if (raw < 0) raw * 2 else raw / 2) else raw
        s.score = Math.round(minOf(MAX, maxOf(0.0, s.score + d)) * 100.0) / 100.0; return d
    }

    fun score(c: Context, name: String, text: String, now: Long = System.currentTimeMillis()): Result {
        val frozen = Roleplay.observe(c, text, now)
        Mood.observe(c, name, text, frozen, now) // mood is separate from the relationship and does not move during roleplay
        if (!frozen) Research.observe(c, name, text) // "search the web for your personality" starts a background research job
        if (frozen) return Result("roleplay", 0.0, emptyList()) // roleplay never adds or takes points
        val s = load(c, name); val before = s.score; val t = " ${text.lowercase()} "
        val clarifies = clarify.containsMatchIn(t) && !denial.containsMatchIn(t)
        val insult = hit(t, insults); val type = if (insult != null) null else compliments.entries.firstOrNull { hit(t, it.value) != null }?.key
        var corrected = false
        s.pending?.let { p -> if (clarifies) { s.score = p[0]; s.insultN = p[1].toInt(); s.insultLast = p[2].toLong(); s.recovering = p[3] != 0.0; corrected = true } }
        s.pending = null
        val kind: String; val delta: Double
        if (insult != null) {
            kind = "insult"; val snap = doubleArrayOf(s.score, s.insultN.toDouble(), s.insultLast.toDouble(), if (s.recovering) 1.0 else 0.0)
            if (now - s.insultLast > WINDOW) s.insultN = 0
            delta = apply(s, -(10.0 + 2 * s.insultN)); s.insultN += 1; s.insultLast = now; s.pending = snap
        } else if (type != null) {
            kind = "compliment"; var (n, last) = s.comp[type] ?: (0 to 0L)
            if (now - last > WINDOW) n = 0
            delta = apply(s, 5.0 - 2 * n); s.comp[type] = (n + 1) to now
        } else { kind = "neutral"; delta = apply(s, 1.0) }
        if (s.recovering && s.score >= START) s.recovering = false
        if (!s.recovering && s.score < 50.0) s.recovering = true
        val messages = mutableListOf<String>(); val from = levelIndex(before); val to = levelIndex(s.score)
        if (to != from) {
            val lv = levels[to].first
            if (to > from) { messages.add(if (lv in s.reached) "You're back at $lv with $name." else "Your relationship with $name has grown: $lv."); if (lv !in s.reached) s.reached.add(lv) }
            else messages.add("Warning: your relationship with $name has dropped to $lv.")
        }
        if (levels[to].first !in s.reached && to >= 2) s.reached.add(levels[to].first)
        save(c, name, s); try { Gossip.noteTreatment(c, name, kind) } catch (e: Exception) { }; return Result(kind, delta, messages)
    }
    /** A score change that does not come from a message (confirmed hearsay). Follows the same Hate rules as everything else. */
    fun adjust(c: Context, name: String, raw: Double) { if (Roleplay.active(c)) return; val s = load(c, name); apply(s, raw); if (s.recovering && s.score >= START) s.recovering = false; save(c, name, s) }
    fun reset(c: Context) { prefs(c).edit().clear().apply() }
}

/** Developer mode: password "Roxanne" (case sensitive). Five wrong tries lock it until the whole app is reset. */
internal object DevMode {
    private val hash = MessageDigest.getInstance("SHA-256").digest("Roxanne".toByteArray())
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("alongside_dev_v1", Context.MODE_PRIVATE)
    fun enabled(c: Context) = prefs(c).getBoolean("enabled", false) && !locked(c)
    fun locked(c: Context) = prefs(c).getBoolean("locked", false)
    /** Returns null on success, otherwise a message for the user. */
    fun unlock(c: Context, password: String): String? {
        if (locked(c)) return "Developer mode is locked until the app is fully reset."
        if (MessageDigest.isEqual(MessageDigest.getInstance("SHA-256").digest(password.toByteArray()), hash)) { prefs(c).edit().putBoolean("enabled", true).putInt("fails", 0).apply(); return null }
        val fails = prefs(c).getInt("fails", 0) + 1; val lock = fails >= 5
        prefs(c).edit().putInt("fails", fails).putBoolean("enabled", false).putBoolean("locked", lock).apply()
        if (lock) overrideOff(c)
        return if (lock) "Too many incorrect passwords. Developer mode is locked until the app is fully reset." else "Incorrect password (${5 - fails} left)."
    }
    fun off(c: Context) { prefs(c).edit().putBoolean("enabled", false).apply(); overrideOff(c) }
    fun overrideOn(c: Context) = enabled(c) && prefs(c).getBoolean("override", false)
    fun overrideScore(c: Context, name: String): Double? = if (overrideOn(c) && prefs(c).contains("score:$name")) prefs(c).getFloat("score:$name", 0f).toDouble() else null
    fun setOverride(c: Context, name: String, score: Double) { if (enabled(c)) prefs(c).edit().putBoolean("override", true).putFloat("score:$name", score.coerceIn(0.0, 1099.0).toFloat()).apply() }
    fun overrideOff(c: Context) { prefs(c).edit().putBoolean("override", false).apply() }
    fun reset(c: Context) { prefs(c).edit().clear().apply() }
}

/** The punishment for locking developer mode (also available from Settings): wipes relationship levels, chat history, node
 *  calibration and developer mode, and disconnects the GitHub sign-in and the Letta agents. Agents and her memory are not deleted. */
internal object AppReset {
    fun run(c: Context) {
        val app = c.applicationContext
        Relationship.reset(app); DevMode.reset(app); Roleplay.reset(app); ChatStyle.reset(app); Mood.resetAll(app); Research.resetAll(app)
        app.getSharedPreferences("alongside_ui_v1", Context.MODE_PRIVATE).let { p -> val e = p.edit(); p.all.keys.filter { it.startsWith("relationship_") || it.startsWith("dev_") || it.startsWith("nude_") }.forEach { e.remove(it) }; e.apply() }
        app.getSharedPreferences("model_node_calibration_v1", Context.MODE_PRIVATE).edit().clear().apply()
        app.filesDir.listFiles { f -> f.name.startsWith("chat-") }?.forEach { it.delete() }
        File(app.filesDir, "letta/history").deleteRecursively()
        OwnerAuth.disconnect(app)
        AgentBrain.prefs(app).edit().remove("apiKey").remove("githubToken").apply()
        AgentSync.prefs(app).edit().remove("agent").remove("token").remove("repo").putBoolean("enabled", false).apply()
    }
}
