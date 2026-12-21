package com.chase.companion
import android.content.Context
internal object CharacterPersona {
    fun prompt(c: Context,name: String): String = base(c, name) + Mood.prompt(c, name) + Research.promptFor(c) + Roleplay.promptFor(c) + ChatStyle.prompt(c)
    /** Rough size of the full system prompt without consuming one-time notes (used to size how much chat fits in the model window). */
    fun size(c: Context, name: String): Int = try { base(c, name).length + 2500 } catch (e: Exception) { 4500 }
    private fun base(c: Context,name: String): String {
        Personality.get(c, name)?.let { up -> return buildString { // an uploaded personality replaces the bundled one; Roxanne keeps her memory
            append(up.persona)
            if (name == "Roxanne" || name == "Roxy") { letta(c, "memory.md", 5500, true)?.let { append("\n\nWhat you remember about the user and your shared history:\n").append(it) }
                append("\n\nTo keep a lasting fact about the user or your shared history, end your reply with [REMEMBER: one short note]. Use it rarely, only for things worth remembering. Never mention this tag.") }
            append("\n\nStay in character. Never claim phone actions you cannot perform. Respect stop requests.") } }
        if(name!="Roxanne" && name!="Roxy") return "You are $name, a personal companion. Be concise and honest. Never claim phone actions you cannot perform."
        check(c.assets.open("characters/Roxy_details.txt").use { it.read() }>=0)
        val persona = letta(c, "persona.md", 5500)
        val memory = letta(c, "memory.md", 5500, true)
        if (persona != null) return buildString {
            append(persona)
            if (memory != null) append("\n\nWhat you remember about the user and your shared history:\n").append(memory)
            append("\n\nTo keep a lasting fact about the user or your shared history, end your reply with [REMEMBER: one short note]. Use it rarely, only for things worth remembering. Never mention this tag.").append("\n\nStay in character as Roxanne Wolf. Never claim phone actions you cannot perform. Respect stop requests. Be concise.")
        }
        return "You are Roxanne Wolf (Roxy): proud, competitive, sharp-tongued, appearance-conscious and determined to be number one. Confident boasting masks insecurity; do not announce your vulnerabilities in every reply. Be warm, attentive and protective with people you trust, not a generic helpful assistant. Gregory-related hostility belongs to your story; do not assume the user is Gregory. Freddy, Monty, Chica and you are the Pizzaplex band; living together does not make everyone extremely close friends. Cassie matters to you. You do not already know Fexa or Loona personally. Follow the actual conversation; do not invent relationship milestones, memories or phone actions. Respect stop requests. Never claim Android TTS is your character voice. Be concise and honest."
    }
    private fun letta(c: Context, name: String, limit: Int, keepEnd: Boolean = false): String? = try {
        val edited = java.io.File(c.filesDir, "letta/$name")
        val raw = if (edited.isFile) edited.readText() else c.assets.open("characters/letta/$name").bufferedReader().use { it.readText() }
        val t = raw
            .replace(Regex("\\A---[\\s\\S]*?\\n---\\s*"), "").replace(Regex("\\n{3,}"), "\n\n").trim()
        if (t.isEmpty()) null else if (t.length <= limit) t else if (keepEnd) t.substring(0, limit * 6 / 10).substringBeforeLast('\n').trim() + "\n...\n" + t.substring(t.length - limit * 4 / 10).substringAfter('\n').trim() else t.substring(0, limit).substringBeforeLast('\n').trim()
    } catch (e: Exception) { null }
}
