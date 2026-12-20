package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Personality upload, same rules as desktop/shared/personality.js: markdown or plain text (optional front matter: name, baseline, volatility),
 *  our JSON, or a common character card. One file per character, kept on the device; it replaces the built-in or imported persona until removed. */
internal object Personality {
    const val MAX_BYTES = 200 * 1024
    private const val MAX_CHARS = 12000
    class Parsed(val name: String, val persona: String, val baselineName: String?, val valence: Double?, val energy: Double?, val volatility: Double?) {
        val mood: Mood.Base get() = Mood.base(baselineName, valence, energy, volatility)
        fun summary() = "${name.ifEmpty { "Unnamed" }} \u00b7 ${persona.length} characters \u00b7 baseline ${baselineName ?: "custom"}, volatility ${volatility ?: 1.0}"
    }

    private fun dir(c: Context) = File(c.filesDir, "personalities").also { it.mkdirs() }
    private fun file(c: Context, name: String) = File(dir(c), name.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(80) + ".json")
    private fun str(o: JSONObject, vararg keys: String): String { for (k in keys) { val v = o.opt(k); if (v is String && v.isNotBlank()) return v.trim() }; return "" }
    private fun list(o: JSONObject, vararg keys: String): List<String> { for (k in keys) { val v = o.opt(k); if (v is JSONArray) return (0 until v.length()).map { v.optString(it).trim() }.filter { it.isNotEmpty() }; if (v is String && v.isNotBlank()) return listOf(v.trim()) }; return emptyList() }

    /** Throws IllegalArgumentException with a readable message when the file is unusable. */
    fun parse(raw: String, filename: String = ""): Parsed {
        val text = raw.removePrefix("\uFEFF").replace("\r\n", "\n")
        require(text.isNotBlank()) { "The file is empty" }
        require(text.toByteArray().size <= MAX_BYTES) { "Personality file too large (200 KB max)" }
        var name = ""; var persona: String; var baseline: String? = null; var volatility: Double? = null; var bv: Double? = null; var be: Double? = null
        if (filename.endsWith(".json", true) || text.trimStart().startsWith("{") || text.trimStart().startsWith("[")) {
            val root = try { JSONObject(text) } catch (e: Exception) { throw IllegalArgumentException("That is not valid JSON") }
            val d = root.optJSONObject("data")?.let { JSONObject(root.toString()).also { r -> it.keys().forEach { k -> r.put(k, it.get(k)) } } } ?: root
            name = str(d, "name", "char_name")
            val parts = ArrayList<String>()
            fun add(title: String, body: String) { if (body.isNotEmpty()) parts.add(if (title.isEmpty()) body else "$title:\n$body") }
            add("", str(d, "persona", "system_prompt", "description", "char_persona"))
            add("Personality", list(d, "personality", "traits").joinToString(", "))
            add("Backstory", str(d, "backstory", "scenario", "char_context"))
            add("How you speak", str(d, "speech_style", "speech", "speaking_style"))
            add("Likes", list(d, "likes").joinToString(", ")); add("Dislikes", list(d, "dislikes").joinToString(", "))
            add("Opinions", list(d, "opinions").joinToString("; ")); add("Boundaries", list(d, "boundaries").joinToString("; "))
            add("Example of how you talk", str(d, "mes_example", "example_dialogue", "examples"))
            persona = parts.joinToString("\n\n")
            val m = d.optJSONObject("mood") ?: d.optJSONObject("mood_profile") ?: JSONObject()
            val b = m.opt("baseline") ?: d.opt("baseline")
            if (b is String) baseline = b else if (b is JSONObject) { bv = b.optDouble("valence").takeIf { !it.isNaN() }; be = b.optDouble("energy").takeIf { !it.isNaN() } }
            volatility = (m.opt("volatility") ?: d.opt("volatility"))?.toString()?.toDoubleOrNull()
        } else {
            var body = text; val fm = Regex("\\A---\\s*\\n([\\s\\S]*?)\\n---\\s*\\n?").find(text)
            if (fm != null) {
                body = text.substring(fm.value.length)
                for (line in fm.groupValues[1].lines()) { val kv = Regex("^\\s*([A-Za-z_-]+)\\s*:\\s*(.+?)\\s*$").find(line) ?: continue; val v = kv.groupValues[2].trim('"', '\''); when (kv.groupValues[1].lowercase()) { "name" -> name = v; "baseline", "mood-baseline" -> baseline = v; "volatility" -> volatility = v.toDoubleOrNull() } }
            }
            persona = body.trim()
        }
        persona = persona.replace(Regex("\\n{3,}"), "\n\n").trim().take(MAX_CHARS)
        require(persona.length >= 20) { "The personality is too short to use (describe who she is in at least a sentence)" }
        val named = baseline?.trim()?.lowercase()?.takeIf { Mood.base(it).let { b -> Mood.labelOf(b.v, b.e) } == it }
        val b = Mood.base(named, bv, be, volatility)
        return Parsed(name.take(60), persona, named, if (named == null) b.v else null, if (named == null) b.e else null, b.vol)
    }

    fun save(c: Context, name: String, p: Parsed) {
        file(c, name).writeText(JSONObject().put("name", p.name).put("persona", p.persona).put("baseline", p.baselineName ?: JSONObject.NULL)
            .put("valence", p.valence ?: JSONObject.NULL).put("energy", p.energy ?: JSONObject.NULL).put("volatility", p.volatility ?: JSONObject.NULL).toString())
        Mood.reset(c, name)
    }
    fun get(c: Context, name: String): Parsed? = try {
        JSONObject(file(c, name).readText()).let { o -> Parsed(o.optString("name"), o.optString("persona"), o.optString("baseline").takeIf { !o.isNull("baseline") && it.isNotEmpty() },
            o.optDouble("valence").takeIf { !o.isNull("valence") && !it.isNaN() }, o.optDouble("energy").takeIf { !o.isNull("energy") && !it.isNaN() }, o.optDouble("volatility").takeIf { !o.isNull("volatility") && !it.isNaN() }) }
    } catch (e: Exception) { null }
    fun delete(c: Context, name: String) { file(c, name).delete(); Mood.reset(c, name) }
    fun resetAll(c: Context) { dir(c).listFiles()?.forEach { it.delete() } }
}
