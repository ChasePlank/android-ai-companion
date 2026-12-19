package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Roleplay mode, driven only by conversation. Same rules as the desktop app (desktop/shared/roleplay.js):
 *  while it is in play nothing moves the relationship (no points added, none taken, no hearsay), the player either tells
 *  the character the story and start or asks for one and accepts or denies it, and what the player enjoys is kept in ONE
 *  global roleplay memory that every character reads. Story events never become a character's own lasting memories. */
internal object Roleplay {
    private const val RP = "(?:role[- ]?play(?:ing)?|rp)"
    private val enter = Regex("\\b(?:let'?s|lets|can we|could we|shall we|i want to|i wanna|i'?d like to|want to|wanna|start|begin|enter|turn on|switch to|go into|play)\\b[^.!?\\n]{0,40}\\b$RP\\b", RegexOption.IGNORE_CASE)
    private val enterAtStart = Regex("^\\s*$RP\\b", RegexOption.IGNORE_CASE)
    private val exit = Regex("\\b(?:stop|end|exit|leave|quit|finish|turn off|no more|done with|back to normal|out of)\\b[^.!?\\n]{0,30}\\b$RP\\b|\\b$RP\\b[^.!?\\n]{0,20}\\b(?:over|off|ended|is done)\\b|\\b(?:end|exit) (?:the )?(?:story|scene)\\b", RegexOption.IGNORE_CASE)
    private val askForOne = Regex("\\b(make|come up|think of|create|invent|suggest|propose|pick|choose|surprise me|your own|you decide|up to you|you choose|any story|something)\\b", RegexOption.IGNORE_CASE)
    private val yes = Regex("^\\s*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|accept(?:ed)?|sounds (?:good|great|fun|perfect)|that works|i like (?:it|that)|love it|let'?s (?:do|go|start)|go ahead|do it|perfect|great)\\b", RegexOption.IGNORE_CASE)
    private val no = Regex("^\\s*(?:no|nope|nah|deny|denied|decline|reject|not (?:really|that)|i don'?t (?:like|want)|something else|another|try again|different)\\b", RegexOption.IGNORE_CASE)
    private val cont = Regex("\\b(?:continue|resume|carry on|keep going|pick (?:it )?up|go on|same (?:one|story)|the last one|where we left)\\b", RegexOption.IGNORE_CASE)
    private val restart = Regex("\\b(?:restart|start (?:over|again|fresh|a new|new)|new (?:one|story)|fresh|from scratch|something (?:new|different)|different (?:one|story))\\b|^\\s*(?:no|nope|nah)\\b", RegexOption.IGNORE_CASE)
    private val recap = Regex("\\b(?:recap|re-cap|summar(?:y|ise|ize)|catch me up|remind me|what (?:has|have|had) happened|what happened|where (?:are|were) we|what'?s (?:going on|happened))\\b", RegexOption.IGNORE_CASE)
    private val mentionsRp = Regex("\\b$RP\\b|\\b(?:story|scene)\\b", RegexOption.IGNORE_CASE)
    private const val LOG_MAX = 24
    private val cancel = Regex("\\b(?:never ?mind|cancel|forget it|forget the (?:story|roleplay|rp)|don'?t want to (?:role-?play|rp)|no roleplay|stop)\\b", RegexOption.IGNORE_CASE)
    private val inline1 = Regex("[:\u2014\u2013]\\s*(.{20,})$", RegexOption.DOT_MATCHES_ALL)
    private val inline2 = Regex("\\b(?:where|in which|about|set in|story is|scenario is)\\b\\s*(.{20,})$", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))
    private val noteTag = Regex("\\[RP-NOTE:\\s*([^\\]\\n]{3,240})\\]")
    private val rememberTag = Regex("\\[REMEMBER:\\s*([^\\]\\n]{3,300})\\]")

    class Entry(val u: String, val a: String)
    class Last(val story: String, val log: List<Entry>)
    class State(val phase: String = "off", val story: String = "", val proposal: String = "", val event: String = "", val lastText: String = "", val lastAt: Long = 0L,
                val lastFrozen: String = "", val log: List<Entry> = emptyList(), val last: Last? = null)
    class Step(val state: State, val event: String, val freeze: Boolean)

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("alongside_roleplay_v1", Context.MODE_PRIVATE)
    private fun logOf(a: JSONArray?): List<Entry> { val out = ArrayList<Entry>(); if (a != null) for (i in 0 until a.length()) { val o = a.optJSONObject(i) ?: continue; out.add(Entry(o.optString("u"), o.optString("a"))) }; return out }
    private fun logJson(l: List<Entry>) = JSONArray().apply { l.forEach { put(JSONObject().put("u", it.u).put("a", it.a)) } }
    fun state(c: Context): State = try {
        val j = JSONObject(prefs(c).getString("state", "{}") ?: "{}")
        val l = j.optJSONObject("last")
        State(j.optString("phase", "off"), j.optString("story"), j.optString("proposal"), j.optString("event"), j.optString("lastText"), j.optLong("lastAt"), j.optString("lastFrozen"),
            logOf(j.optJSONArray("log")), if (l == null) null else Last(l.optString("story"), logOf(l.optJSONArray("log"))))
    } catch (e: Exception) { State() }
    private fun save(c: Context, s: State) {
        val j = JSONObject().put("phase", s.phase).put("story", s.story).put("proposal", s.proposal).put("event", s.event)
            .put("lastText", s.lastText).put("lastAt", s.lastAt).put("lastFrozen", s.lastFrozen).put("log", logJson(s.log))
        s.last?.let { j.put("last", JSONObject().put("story", it.story).put("log", logJson(it.log))) }
        prefs(c).edit().putString("state", j.toString()).apply()
    }
    fun active(c: Context) = state(c).phase != "off"

    private fun clip(s: String, n: Int) = s.replace(Regex("\\s+"), " ").trim().take(n)
    private fun inlineStory(t: String): String { val m = inline1.find(t) ?: inline2.find(t); return if (m != null) clip(m.groupValues[1], 1200) else "" }
    private fun isEnter(t: String) = enter.containsMatchIn(t) || enterAtStart.containsMatchIn(t)

    private fun cp(p: State, phase: String = p.phase, story: String = p.story, proposal: String = p.proposal, event: String = "", log: List<Entry> = p.log, last: Last? = p.last) =
        State(phase, story, proposal, event, p.lastText, p.lastAt, p.lastFrozen, log, last)

    /** Pure: what one message does to the state. */
    fun step(prev: State, text: String): Step {
        val was = prev.phase != "off"
        fun done(event: String, phase: String = prev.phase, story: String = prev.story, proposal: String = prev.proposal, log: List<Entry> = prev.log, last: Last? = prev.last) =
            Step(cp(prev, phase, story, proposal, event, log, last), event, was || phase != "off" || event == "exit" || event == "recap")
        fun begin(t: String): Step {
            val own = inlineStory(t)
            if (own.isNotEmpty()) return done("enter-own", "on", own, "", emptyList())
            if (askForOne.containsMatchIn(t)) return done("enter-propose", "proposing", "", "", emptyList())
            return done("enter-ask", "setup", "", "", emptyList())
        }
        fun resumeLast(): Step = done("resumed", "on", prev.last?.story ?: "", "", prev.last?.log ?: emptyList())
        val isExit = exit.containsMatchIn(text)
        val recapOk = (prev.phase == "on" || prev.phase == "resume" || (prev.last != null && mentionsRp.containsMatchIn(text))) && recap.containsMatchIn(text) && !(prev.phase == "on" && isExit)
        if (prev.phase == "off") {
            if (isExit) return done("")
            if (recapOk && prev.last != null) return done("recap")
            if (prev.last != null && cont.containsMatchIn(text) && mentionsRp.containsMatchIn(text)) return resumeLast()
            if (!isEnter(text)) return done("")
            if (prev.last != null && inlineStory(text).isEmpty()) return done("enter-resume", "resume", "", "")
            return begin(text)
        }
        if (isExit || (prev.phase != "on" && cancel.containsMatchIn(text) && text.length < 80)) {
            if (prev.phase == "on") return done("exit", "off", "", "", emptyList(), if (prev.story.isNotEmpty()) Last(prev.story, prev.log.takeLast(LOG_MAX)) else prev.last)
            return done("cancelled", "off", "", "", emptyList())
        }
        if (recapOk) return done("recap")
        if (prev.phase == "resume") {
            if (inlineStory(text).isNotEmpty() || (isEnter(text) && askForOne.containsMatchIn(text))) return begin(text)
            if (cont.containsMatchIn(text) || yes.containsMatchIn(text)) return resumeLast()
            if (restart.containsMatchIn(text)) return if (askForOne.containsMatchIn(text)) begin(text) else done("enter-ask", "setup", "", "", emptyList())
            return done("resume-ask")
        }
        if (prev.phase == "setup") return if (askForOne.containsMatchIn(text) && text.length < 120) done("enter-propose", "proposing") else done("own-story", "on", clip(text, 1200), prev.proposal, emptyList())
        if (prev.phase == "proposing") {
            if (no.containsMatchIn(text)) return done("denied", proposal = "")
            if (yes.containsMatchIn(text)) return done("accepted", "on", prev.proposal.ifEmpty { "the story the character just proposed" }, "", emptyList())
            return done("revise")
        }
        return done("")
    }

    /** Applies a user message once. Every chat path may call this; a repeat of the same text within a minute is ignored. Returns true when the relationship must not move. */
    @Synchronized fun observe(c: Context, text: String, now: Long = System.currentTimeMillis()): Boolean {
        val s = state(c)
        if (text == s.lastText && now - s.lastAt < 60000L) return s.phase != "off" || text == s.lastFrozen
        val r = step(s, text)
        val n = r.state
        save(c, State(n.phase, n.story, n.proposal, r.event, text, now, if (r.freeze) text else s.lastFrozen, n.log, n.last))
        autoNotes(c, r.event, n, text)
        return r.freeze
    }

    private fun autoNotes(c: Context, event: String, s: State, text: String) {
        when (event) {
            "enter-own", "own-story" -> addMemory(c, listOf("Player set their own story: ${clip(s.story, 160)}"))
            "accepted" -> addMemory(c, listOf("Player accepted a proposed story: ${clip(s.story, 160)}"))
            "denied" -> addMemory(c, listOf("Player turned down a story the character proposed"))
            "revise" -> addMemory(c, listOf("Player asked to change the proposed story: ${clip(text, 140)}"))
        }
    }

    // ---- the one global roleplay memory (every character reads it, none owns it) ----
    private fun memFile(c: Context) = File(c.filesDir, "roleplay-memory.md")
    fun memory(c: Context): String = try { memFile(c).readText() } catch (e: Exception) { "" }
    @Synchronized fun addMemory(c: Context, notes: List<String>) {
        try {
            val existing = memory(c); val fresh = notes.map { clip(it, 240) }.filter { it.isNotEmpty() && !existing.contains(it) }
            if (fresh.isEmpty()) return
            val lines = (existing.lines().filter { it.isNotBlank() } + fresh.map { "- $it" }).takeLast(200)
            memFile(c).writeText(lines.joinToString("\n") + "\n")
        } catch (e: Exception) { }
    }

    private fun logText(l: List<Entry>, n: Int) = l.takeLast(n).joinToString("\n") { "User: ${it.u}\nYou: ${it.a}" }

    /** Extra system-prompt text for the current state, plus the shared roleplay tastes. Shown to every character, in and out of roleplay. */
    fun promptFor(c: Context): String {
        val s = state(c); val out = StringBuilder()
        val lines = ArrayList<String>()
        when (s.phase) {
            "on" -> {
                lines.add("ROLEPLAY MODE is ON. You and the user are acting out a story together. The story and its start: ${s.story}")
                lines.add("Stay inside the story and answer as your character in it, in the world of the story. Do not leave the story unless the user asks to stop. Keep your own personality; do not become someone else.")
                lines.add("Nothing said or done in the story changes how you really feel about the user: it is play. Do not treat story insults or story affection as real, and do not mention points or a relationship score.")
                if (s.event == "enter-own" || s.event == "own-story" || s.event == "accepted") lines.add("Begin the story now, starting where the user set it. Write the opening scene and leave room for the user to act.")
            }
            "setup" -> lines.add("The user just asked to roleplay without giving a story. In one or two warm sentences, ask if they already have a story idea and how it should start, or if they would like you to suggest one. Do not begin the story yet.")
            "resume" -> lines.add(if (s.event == "resume-ask") "The user did not say whether to continue the earlier roleplay or start a new one. Ask again briefly: continue the last one, or restart with a new story?"
                else "The user wants to roleplay and you two already have an earlier roleplay that was stopped. Its story: ${s.last?.story.orEmpty()}\nHow it ended up:\n${logText(s.last?.log.orEmpty(), 4)}\nIn a sentence or two, ask whether they want to continue that one or restart with a new story (they can also ask for a recap first). Do not begin yet.")
            "proposing" -> lines.add(when (s.event) {
                "denied" -> "The user turned that story down. Offer a different one, with a clearly different premise, in a short paragraph (setting, who each of you is, how it starts), then ask if they want it."
                "revise" -> "The user wants changes to your proposed story. Offer the revised version in a short paragraph and ask if they want it."
                else -> "The user wants you to come up with a roleplay story. Propose ONE in a short paragraph (setting, who each of you is, how it starts), then ask if they want it or would like a different one. Do not begin the story yet."
            })
        }
        if (s.event == "resumed") lines.add("The earlier roleplay is being continued. Recent moments, for you to pick up from:\n${logText(s.log, 8)}\nGive a one or two sentence recap of where the story stands, then carry on the scene from where it stopped and leave room for the user to act.")
        if (s.event == "recap") {
            val story = if (s.phase == "off") s.last?.story.orEmpty() else s.story; val log = if (s.phase == "off") s.last?.log.orEmpty() else s.log
            lines.add("The user asked for a recap of the roleplay${if (s.phase == "off") " you stopped earlier" else ""}. Story: $story\nWhat happened so far:\n${logText(log, 16)}\nStep out of the scene and summarise it in a short paragraph: how it started, what happened, where things stand now." +
                if (s.phase == "on") " Then ask if they want to carry on, and wait for their answer." else " Then ask whether they want to continue it or restart. Do not resume the scene yet.")
        }
        if (s.event == "exit") lines.add("The user just ended the roleplay. Step out of the story in a sentence or two, as yourself, and carry on normally.")
        if (s.event == "cancelled") lines.add("The user decided not to roleplay after all. Say that is fine in a sentence, and carry on normally.")
        if (s.phase == "on" || s.event == "exit") lines.add("You may save what the player seems to enjoy in roleplay (genres, tone, pace, style of reply, things they asked for or disliked) for every character to use later: add at most 2 tags like [RP-NOTE: prefers slow-burn mystery and short replies]. Keep them about the player's taste, not secrets or personal details. Do NOT use [REMEMBER: ...] during roleplay.")
        if (lines.isNotEmpty()) out.append("\n\n").append(lines.joinToString("\n"))
        val m = memory(c).trim()
        if (m.isNotEmpty()) out.append("\n\nRoleplay tastes the player has shown across all characters (shared). Let them quietly shape how you write, especially in stories. Never quote or announce them:\n").append(m.lines().takeLast(40).joinToString("\n").takeLast(3000))
        return out.toString()
    }

    /** After a reply: saves [RP-NOTE] tags to the global memory, remembers a proposal, and removes the tags. During roleplay [REMEMBER] tags are dropped so story events never become real memories. */
    fun afterReply(c: Context, reply: String): String {
        val s = state(c); val rpPlay = s.phase != "off" || s.event == "exit" || s.event == "cancelled" || s.event == "recap"
        if (rpPlay) addMemory(c, noteTag.findAll(reply).map { it.groupValues[1].trim().replace(Regex("\\s+"), " ") }.distinct().take(2).toList())
        var out = reply.replace(noteTag, "")
        if (rpPlay) out = out.replace(rememberTag, "")
        out = out.replace(Regex("[ \\t]+\\n"), "\n").trim().ifEmpty { reply.replace(noteTag, "").trim() }
        if (s.phase == "proposing") save(c, cp(s, proposal = clip(out, 1200), event = s.event))
        else if (s.phase == "on" && s.event != "recap") save(c, State(s.phase, s.story, s.proposal, s.event, s.lastText, s.lastAt, s.lastFrozen, (s.log + Entry(clip(s.lastText, 160), clip(out, 260))).takeLast(LOG_MAX), s.last))
        return out
    }
    /** True while story events must not become a character's lasting memories. */
    fun suppressMemory(c: Context): Boolean { val s = state(c); return s.phase != "off" || s.event == "exit" || s.event == "cancelled" || s.event == "recap" }

    fun reset(c: Context) { prefs(c).edit().clear().apply(); try { memFile(c).delete() } catch (e: Exception) { } }
}
