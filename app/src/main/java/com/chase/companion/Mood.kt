package com.chase.companion

import android.content.Context
import org.json.JSONObject
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/** Moods, same rules as desktop/shared/mood.js: a baseline temperament from the personality, and a current mood (valence, energy) that moves with how
 *  the player talks, long silences and the time of day, then eases back. It colours tone only, never touches the relationship, and does not move during roleplay. */
internal object Mood {
    class Base(val v: Double = 0.15, val e: Double = 0.1, val vol: Double = 1.0)
    class State(val v: Double, val e: Double, val t: Long) { val label: String get() = labelOf(v, e) }

    private val moods: Map<String, Triple<Double, Double, String>> = linkedMapOf(
        "happy" to Triple(0.7, 0.3, "warm, upbeat, quick to laugh"), "excited" to Triple(0.6, 0.8, "fast, eager, lots of energy, exclamation-prone"),
        "playful" to Triple(0.5, 0.5, "teasing, jokey, mischievous"), "affectionate" to Triple(0.7, -0.1, "soft, caring, a little tender"),
        "content" to Triple(0.4, -0.2, "relaxed and easy, in no hurry"), "calm" to Triple(0.1, -0.4, "quiet, steady, unbothered"),
        "curious" to Triple(0.2, 0.4, "interested, wants to hear more"), "smug" to Triple(0.4, 0.3, "pleased with herself, a bit boastful"),
        "even" to Triple(0.0, 0.0, "ordinary, neither up nor down"), "tired" to Triple(-0.1, -0.8, "low energy, short replies, a little yawny"),
        "bored" to Triple(-0.3, -0.4, "flat, easily distracted, wants something to happen"), "lonely" to Triple(-0.5, -0.3, "a bit wistful, glad you are here, misses you"),
        "sad" to Triple(-0.7, -0.4, "subdued and quiet, needs gentleness"), "anxious" to Triple(-0.4, 0.5, "restless, worries out loud"),
        "annoyed" to Triple(-0.5, 0.4, "curt, sarcastic, short patience"), "angry" to Triple(-0.8, 0.8, "sharp and heated, but never cruel"))
    private const val HALF_LIFE_H = 3.0
    private val strongPos = listOf("love you", "miss you", "proud of you", "you are amazing", "you're amazing", "the best", "beautiful", "so pretty", "so cute", "thank you", "thanks", "you rock", "you are awesome", "you're awesome", "haha", "lol", "lmao", "\u2764", "\uD83D\uDE0A", "\uD83D\uDE02", "\uD83E\uDD70")
    private val mildPos = listOf("nice", "cool", "great", "good ", "glad", "fun", "happy", "awesome", "congrats")
    private val strongNeg = listOf("hate you", "stupid", "idiot", "shut up", "ugly", "worthless", "useless", "annoying", "go away", "dumb", "trash", "loser", "pathetic")
    private val mildNeg = listOf("boring", "whatever", "meh", "ugh", "sucks", "bad ", "wrong", "disappointed")
    private val sad = listOf("i am sad", "i'm sad", "depressed", "i feel down", "i cried", "lonely", "rough day", "bad day", "stressed")
    private val shortReply = Regex("^\\s*(ok|k|fine|sure|hm+|idk)\\W*$", RegexOption.IGNORE_CASE)
    private val shout = Regex("\\b[A-Z]{4,}\\b")

    private fun clamp(x: Double, lo: Double = -1.0, hi: Double = 1.0) = max(lo, min(hi, x))
    fun labelOf(v: Double, e: Double): String = moods.minByOrNull { (_, m) -> (m.first - v).pow(2) + (m.second - e).pow(2) }?.key ?: "even"
    private fun strength(v: Double, e: Double) = hypot(v, e).let { if (it < 0.35) "slightly" else if (it < 0.7) "quite" else "very" }
    private fun hourEnergy(h: Int) = if (h < 6) -0.5 else if (h < 9) -0.1 else if (h < 18) 0.1 else if (h < 22) 0.0 else -0.3

    /** A baseline from a mood name (or numbers) and a volatility. */
    fun base(name: String?, valence: Double? = null, energy: Double? = null, volatility: Double? = null): Base {
        val d = Base(); val m = name?.trim()?.lowercase()?.let { moods[it] }
        return Base(clamp(m?.first ?: valence ?: d.v), clamp(m?.second ?: energy ?: d.e), clamp(volatility ?: d.vol, 0.3, 2.0))
    }
    private fun baseFor(c: Context, name: String): Base = Personality.get(c, name)?.mood ?: if (name == "Roxanne" || name == "Roxy") base("smug", volatility = 1.25) else Base()

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("alongside_mood_v1", Context.MODE_PRIVATE)
    fun state(c: Context, name: String): State? = try { JSONObject(prefs(c).getString("m_$name", null) ?: return null).let { State(it.getDouble("v"), it.getDouble("e"), it.getLong("t")) } } catch (e: Exception) { null }
    private fun save(c: Context, name: String, s: State) { prefs(c).edit().putString("m_$name", JSONObject().put("v", s.v).put("e", s.e).put("t", s.t).toString()).apply() }

    private fun has(t: String, w: List<String>) = w.any { t.contains(it) }
    /** Moves a mood forward to now and applies one player message (null text: time only). A frozen update (roleplay) skips the message and the silence effect. */
    fun update(prev: State?, text: String?, now: Long, b: Base, frozen: Boolean): State {
        val s = prev ?: State(b.v, b.e, now)
        val hours = max(0.0, (now - s.t) / 3600000.0)
        val hour = java.util.Calendar.getInstance().also { it.timeInMillis = now }.get(java.util.Calendar.HOUR_OF_DAY)
        val k = 1 - 0.5.pow(hours / HALF_LIFE_H)
        var v = s.v + (b.v - s.v) * k; var e = s.e + (clamp(b.e + hourEnergy(hour)) - s.e) * k
        if (!frozen && text != null) {
            if (hours > 8) v -= 0.3 * min(1.0, (hours - 8) / 24) * b.vol
            val t = " ${text.lowercase()} "; var dv = 0.0; var de = 0.0
            val hits = min(2, strongNeg.count { t.contains(it) })
            if (hits > 0) { dv -= 0.45 * hits; de += 0.2 * hits }
            if (has(t, mildNeg)) { dv -= 0.15; de += 0.05 }
            if (has(t, strongPos)) { dv += 0.25; de += 0.1 }
            if (has(t, mildPos)) dv += 0.1
            if (has(t, sad)) { dv -= 0.1; de -= 0.1 }
            de += min(0.3, text.count { it == '!' } * 0.08) + (if (shout.containsMatchIn(text)) 0.1 else 0.0)
            if (shortReply.matches(text)) { dv -= 0.05; de -= 0.05 }
            v += dv * b.vol; e += de * b.vol
        }
        return State(clamp(v), clamp(e), now)
    }

    /** Call with each player message (Relationship.score and AgentBrain.reply do). */
    fun observe(c: Context, name: String, text: String, frozen: Boolean, now: Long = System.currentTimeMillis()) {
        save(c, name, update(state(c, name), text, now, baseFor(c, name), frozen))
    }
    fun prompt(c: Context, name: String): String {
        if (Roleplay.state(c).phase != "off" || Roleplay.state(c).event.isNotEmpty()) return ""
        val m = state(c, name) ?: update(null, null, System.currentTimeMillis(), baseFor(c, name), true)
        val l = labelOf(m.v, m.e); val tip = moods[l]?.third.orEmpty()
        return "\n\nYour current mood: ${strength(m.v, m.e)} $l ($tip). Let it colour your tone, how long you reply and how patient you are, in your own personality's way. Never announce it like a status report; mention it only if it comes up naturally. A bad mood makes you curt or sulky, never cruel, and it eases as the conversation does."
    }
    /** Resets a character's mood to her baseline (used when a personality is uploaded or removed). */
    fun reset(c: Context, name: String) { prefs(c).edit().remove("m_$name").apply() }
    fun resetAll(c: Context) { prefs(c).edit().clear().apply() }
}
