package com.chase.companion

import android.content.Context

/** How normal (non-roleplay) chat should feel: a friend texting, not an assistant. Same rules as desktop/shared/chatstyle.js.
 *  The prompt asks for it, and tidy() enforces it, because small local models ignore prompts. There is no message limit anywhere. */
internal object ChatStyle {
    private const val STYLE = "CONVERSATION STYLE: Talk like a close friend texting, not an assistant. React to what they said, share your own take, a related thought, a short story or something from your own world, tease a little. Most replies are statements and end WITHOUT a question. Never ask \"how can I help\", \"what do you want to talk about\", \"what's on your mind\" or \"anything else?\", never offer help nobody asked for, and never end on a stock check-in. Ask a question only when you are truly curious, and not in most messages. If they send something short (\"ok\", \"lol\", \"hm\"), answer in kind or carry the thread yourself instead of quizzing them. Let replies be as short or long as feels natural."
    private val generic = Regex("\\b(how (?:can|may|could) i (?:help|assist)|what(?:'s| is) on your mind|what (?:do|would) you (?:want|wanna|like) to (?:talk|chat|discuss)|anything (?:else )?(?:i can|you(?:'d| would)? (?:like|want))|is there anything|what can i do for you|how (?:are|is) you(?:r day)? (?:doing|feeling|going) today|how'?s your day)\\b", RegexOption.IGNORE_CASE)
    private val sentence = Regex("[^.!?\\n]+[.!?]*[\"'\u201d\u2019)*_~]*\\s*|\\n+")
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("alongside_chatstyle_v1", Context.MODE_PRIVATE)
    private fun asks(t: String) = t.trimEnd { it.isWhitespace() || it.isSurrogate() || it in "\"'\u201d\u2019)*_~" || Character.getType(it) == Character.OTHER_SYMBOL.toInt() }.endsWith("?")
    /** Whether her last two replies ended in a question, newest last. */
    private fun recent(c: Context): List<Boolean> = (prefs(c).getString("asked", "") ?: "").map { it == '1' }

    fun prompt(c: Context): String = if (Roleplay.state(c).phase != "off" || Roleplay.state(c).event.isNotEmpty()) "" else
        "\n\n" + STYLE + (if (recent(c).any { it }) " You asked a question recently, so do not ask one in this reply." else "")

    /** Call on every finished reply (after roleplay handling). Drops a stock check-in or a second question in a row; never empties the reply. */
    fun tidy(c: Context, reply: String): String {
        val s = Roleplay.state(c)
        if (s.phase != "off" || s.event.isNotEmpty()) return reply // roleplay setup, recap and story replies may ask what they need to
        val before = recent(c); var out = reply
        val parts = sentence.findAll(reply.trimEnd()).map { it.value }.toList(); var i = parts.size - 1
        while (i >= 0 && parts[i].isBlank()) i--
        if (i >= 1 && asks(parts[i]) && (generic.containsMatchIn(parts[i]) || before.any { it })) {
            val kept = parts.subList(0, i).joinToString("").trimEnd()
            if (kept.any { it.isLetterOrDigit() }) out = kept
        }
        prefs(c).edit().putString("asked", (before + asks(out)).takeLast(2).joinToString("") { if (it) "1" else "0" }).apply()
        return out
    }
    fun reset(c: Context) { prefs(c).edit().clear().apply() }
}
