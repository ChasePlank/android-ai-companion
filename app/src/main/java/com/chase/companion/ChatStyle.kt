package com.chase.companion

import android.content.Context

/** How normal (non-roleplay) chat should feel: a friend texting, not an assistant. Same rules as desktop/shared/chatstyle.js.
 *  The prompt asks for it, and tidy() enforces it, because small local models ignore prompts. There is no message limit anywhere. */
internal object ChatStyle {
    private const val STYLE = "CONVERSATION STYLE: Talk like a close friend texting, not an assistant. React to what they said, share your own take, a related thought, a short story or something from your own world, tease a little. Most replies are statements and end WITHOUT a question. Never ask \"how can I help\", \"what do you want to talk about\", \"what's on your mind\" or \"anything else?\", never offer help nobody asked for, and never end on a stock check-in. Ask a question only when you are truly curious, and not in most messages. If they send something short (\"ok\", \"lol\", \"hm\"), answer in kind or carry the thread yourself instead of quizzing them. Never ask something they have already answered, and never restate their answer back to them before moving on: take it as known and respond to it with something new. Let replies be as short or long as feels natural."
    private val generic = Regex("\\b(how (?:can|may|could) i (?:help|assist)|what(?:'s| is) on your mind|what (?:do|would) you (?:want|wanna|like) to (?:talk|chat|discuss)|anything (?:else )?(?:i can|you(?:'d| would)? (?:like|want))|is there anything|what can i do for you|how (?:are|is) you(?:r day)? (?:doing|feeling|going) today|how'?s your day)\\b", RegexOption.IGNORE_CASE)
    private val sentence = Regex("[^.!?\\n]+[.!?]*[\"'\u201d\u2019)*_~]*\\s*|\\n+")
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("alongside_chatstyle_v1", Context.MODE_PRIVATE)
    private fun asks(t: String) = t.trimEnd { it.isWhitespace() || it.isSurrogate() || it in "\"'\u201d\u2019)*_~" || Character.getType(it) == Character.OTHER_SYMBOL.toInt() }.endsWith("?")
    private val stop = ("the and you your are was were for with that this have has had not but what when where who how why can could would should did does about just like get got its it's you're i'm dont don't really very been into from they them then than there here out all any some one").split(" ").toSet()
    private val complaint = Regex("\\b(?:i(?:'ve| have)?\\s+(?:(?:just|already)\\s+(?:answered|told you|said|mentioned)|answered (?:that|it|this)|told you (?:that|already))|you(?:'ve| have)?\\s+already\\s+(?:asked|said|told)|(?:stop|quit)\\s+(?:asking|repeating)|you(?:'re| are)\\s+(?:repeating|looping)|same question|asked (?:me )?that (?:already|before))\\b", RegexOption.IGNORE_CASE)
    private val fallbacks = listOf("Right, you already told me. Got it.", "Okay, noted. I will stop going in circles.", "Yep, you said that. Moving on.")
    private fun words(t: String): Set<String> = t.lowercase().replace(Regex("[^a-z0-9' ]+"), " ").split(Regex("\\s+")).filter { it.length > 2 && it !in stop }.toSet()
    internal fun similarity(a: String, b: String): Double { val x = words(a); val y = words(b); if (x.isEmpty() || y.isEmpty()) return 0.0; val n = x.count { it in y }; return n.toDouble() / (x.size + y.size - n) }
    private fun questionsIn(t: String): List<String> = sentence.findAll(t).map { it.value.trim() }.filter { it.isNotEmpty() && asks(it) }.toList()

    /** Her last four replies, oldest first, kept on the device. */
    private fun replies(c: Context): List<String> = (prefs(c).getString("replies", "") ?: "").split('\u0001').filter { it.isNotEmpty() }
    private fun remember(c: Context, reply: String) { prefs(c).edit().putString("replies", (replies(c) + reply.replace('\u0001', ' ')).takeLast(4).joinToString("\u0001")).apply() }
    private fun recent(c: Context): List<Boolean> = replies(c).takeLast(2).map { asks(it) }

    fun prompt(c: Context): String {
        if (Roleplay.state(c).phase != "off" || Roleplay.state(c).event.isNotEmpty()) return ""
        val sb = StringBuilder("\n\n").append(STYLE)
        if (recent(c).any { it }) sb.append(" You asked a question recently, so do not ask one in this reply.")
        val asked = replies(c).flatMap { questionsIn(it) }.takeLast(4)
        if (asked.isNotEmpty()) sb.append(" Questions you already asked, which must not come back even reworded: ").append(asked.joinToString(" ") { "\"" + it.take(120) + "\"" })
        if (complaint.containsMatchIn(Roleplay.state(c).lastText)) sb.append(" The user is telling you they already answered, or that you are repeating yourself. Believe them: do not ask it again, do not repeat or rephrase their answer back to them, at most a two-word sorry, then say something new.")
        return sb.toString()
    }

    /** Call on every finished reply (after roleplay handling). Drops a stock check-in, a second question in a row, or a question she already asked; never empties the reply.
     *  A reply that is only a repeated question becomes a short acknowledgement. */
    fun tidy(c: Context, reply: String): String {
        val s = Roleplay.state(c)
        if (s.phase != "off" || s.event.isNotEmpty()) return reply // roleplay setup, recap and story replies may ask what they need to
        val before = replies(c); var out = reply
        val parts = sentence.findAll(reply.trimEnd()).map { it.value }.toList(); var i = parts.size - 1
        while (i >= 0 && parts[i].isBlank()) i--
        if (i >= 0 && asks(parts[i])) {
            val consecutive = before.takeLast(2).any { asks(it) }
            val again = before.any { r -> questionsIn(r).any { similarity(parts[i], it) >= 0.5 } }
            if (i < 1) { if (again) out = fallbacks[reply.length % fallbacks.size] }
            else if (generic.containsMatchIn(parts[i]) || consecutive || again) {
                val kept = parts.subList(0, i).joinToString("").trimEnd()
                if (kept.any { it.isLetterOrDigit() }) out = kept
            }
        }
        remember(c, out)
        return out
    }
    fun reset(c: Context) { prefs(c).edit().clear().apply() }
}
