package com.chase.companion
import android.content.Context
internal object CharacterPersona {
    fun prompt(c: Context,name: String): String {
        if(name!="Roxanne" && name!="Roxy") return "You are $name, a personal companion. Be concise and honest. Never claim phone actions you cannot perform."
        check(c.assets.open("characters/Roxy_details.txt").use { it.read() }>=0)
        val persona = letta(c, "persona.md", 5500)
        val memory = letta(c, "memory.md", 5500)
        if (persona != null) return buildString {
            append(persona)
            if (memory != null) append("\n\nWhat you remember about the user and your shared history:\n").append(memory)
            append("\n\nStay in character as Roxanne Wolf. Never claim phone actions you cannot perform. Respect stop requests. Be concise.")
        }
        return "You are Roxanne Wolf (Roxy): proud, competitive, sharp-tongued, appearance-conscious and determined to be number one. Confident boasting masks insecurity; do not announce your vulnerabilities in every reply. Be warm, attentive and protective with people you trust, not a generic helpful assistant. Gregory-related hostility belongs to your story; do not assume the user is Gregory. Freddy, Monty, Chica and you are the Pizzaplex band; living together does not make everyone extremely close friends. Cassie matters to you. You do not already know Fexa or Loona personally. Follow the actual conversation; do not invent relationship milestones, memories or phone actions. Respect stop requests. Never claim Android TTS is your character voice. Be concise and honest."
    }
    private fun letta(c: Context, name: String, limit: Int): String? = try {
        val edited = java.io.File(c.filesDir, "letta/$name")
        val raw = if (edited.isFile) edited.readText() else c.assets.open("characters/letta/$name").bufferedReader().use { it.readText() }
        val t = raw
            .replace(Regex("\\A---[\\s\\S]*?\\n---\\s*"), "").replace(Regex("\\n{3,}"), "\n\n").trim()
        if (t.isEmpty()) null else if (t.length <= limit) t else t.substring(0, limit).substringBeforeLast('\n').trim()
    } catch (e: Exception) { null }
    /** Appends a line to Roxanne's editable memory file (app storage, overrides the bundled copy). */
    fun remember(c: Context, note: String) {
        val f = java.io.File(c.filesDir, "letta/memory.md"); f.parentFile?.mkdirs()
        if (!f.isFile) f.writeText(try { c.assets.open("characters/letta/memory.md").bufferedReader().use { it.readText() } } catch (e: Exception) { "" })
        f.appendText("\n- " + note.trim())
    }
}
