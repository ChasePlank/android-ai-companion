package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Imports Letta agents (from a Letta server you run, or an exported .af file) into the same folder layout the desktop uses,
 *  so they sync between devices. Letta Cloud is not used. The server key is used for the requests only and never stored. */
internal object LettaImport {
    class Imported(val slug: String, val name: String, val blocks: Int)
    private val slugBad = Regex("[^a-z0-9._-]+")
    fun slugify(s: String?): String = (s ?: "").lowercase().replace(slugBad, "-").trim('-', '.').take(60).ifEmpty { "agent" }
    fun safeLabel(s: String?): String { val r = (s ?: "block").replace(Regex("[^A-Za-z0-9._-]+"), "_"); return (if (r.startsWith(".")) "_" + r.trimStart('.') else r).take(80).ifEmpty { "block" } }

    private class Block(val label: String, val value: String)

    private fun write(c: Context, name: String, blocks: List<Block>, taken: MutableSet<String>, suffix: String): Imported {
        var slug = slugify(name); if (slug in taken) slug = "$slug-$suffix"
        taken.add(slug)
        val dir = File(AgentSync.agentRoot(c, slug), "blocks"); dir.mkdirs()
        for (b in blocks) File(dir, safeLabel(b.label) + ".md").writeText(b.value)
        val p = AgentSync.prefs(c); p.edit().putStringSet("agents", p.getStringSet("agents", emptySet())!! + slug).apply()
        return Imported(slug, name, blocks.size)
    }
    private fun existing(c: Context): MutableSet<String> = (File(c.filesDir, "agents").list()?.toList() ?: emptyList()).toMutableSet()

    private fun get(base: String, key: String, path: String): String {
        val h = URL(base.trimEnd('/') + path).openConnection() as HttpURLConnection
        h.connectTimeout = 10000; h.readTimeout = 30000; h.instanceFollowRedirects = false; h.setRequestProperty("Accept", "application/json")
        if (key.isNotEmpty()) h.setRequestProperty("Authorization", "Bearer $key")
        try { val ok = h.responseCode in 200..299; val t = (if (ok) h.inputStream else h.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (!ok) throw java.io.IOException("Letta $path -> HTTP ${h.responseCode}: ${t.take(160)}"); return t } finally { h.disconnect() }
    }
    private fun items(t: String): JSONArray = if (t.trimStart().startsWith("[")) JSONArray(t) else JSONObject(t).optJSONArray("items") ?: JSONArray()

    /** Blocking; call off the main thread. */
    fun fromServer(c: Context, baseUrl: String, key: String): List<Imported> {
        require(baseUrl.startsWith("http://") || baseUrl.startsWith("https://")) { "Server URL must start with http:// or https://" }
        val taken = existing(c); val out = ArrayList<Imported>(); var after: String? = null
        for (page in 0 until 50) {
            val arr = items(get(baseUrl, key, "/v1/agents/?include=agent.blocks&limit=100" + (after?.let { "&after=" + URLEncoder.encode(it, "UTF-8") } ?: "")))
            for (i in 0 until arr.length()) {
                val a = arr.getJSONObject(i); val id = a.optString("id"); var bl = a.optJSONArray("blocks")
                if (bl == null || bl.length() == 0) bl = items(get(baseUrl, key, "/v1/agents/${URLEncoder.encode(id, "UTF-8")}/core-memory/blocks"))
                val blocks = (0 until bl.length()).map { bl.getJSONObject(it) }.filter { it.optString("label").isNotEmpty() }.map { Block(it.getString("label"), it.optString("value")) }
                out.add(write(c, a.optString("name"), blocks, taken, id.takeLast(6)))
            }
            val last = if (arr.length() > 0) arr.getJSONObject(arr.length() - 1).optString("id") else ""
            if (arr.length() < 100 || last.isEmpty() || last == after) break; after = last
        }
        return out
    }

    /** Reads an exported .af file: current layout (blocks at top level, referenced by id) or older layouts with memory under the agent. */
    fun fromFile(c: Context, text: String): List<Imported> {
        val j = try { JSONObject(text) } catch (e: Exception) { throw IllegalArgumentException("That file is not a Letta agent file (.af)") }
        val top = j.optJSONArray("blocks") ?: JSONArray(); val byId = HashMap<String, JSONObject>()
        for (i in 0 until top.length()) top.getJSONObject(i).let { byId[it.optString("id")] = it }
        fun fromMap(m: JSONObject?): List<Block> = m?.keys()?.asSequence()?.mapNotNull { k -> val v = m.opt(k); if (v == null || v == JSONObject.NULL) null else Block(k, if (v is JSONObject) v.optString("value") else v.toString()) }?.toList() ?: emptyList()
        val agents: List<JSONObject> = when {
            j.optJSONArray("agents") != null -> j.getJSONArray("agents").let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
            j.optJSONObject("agent_state") != null -> listOf(j.getJSONObject("agent_state"))
            j.has("name") || j.has("memory") || j.has("memory_blocks") -> listOf(j)
            else -> emptyList()
        }
        val taken = existing(c); val out = ArrayList<Imported>()
        for (a in agents) {
            var blocks: List<Block> = emptyList()
            for (k in listOf("memory_blocks", "core_memory")) a.optJSONArray(k)?.let { arr -> if (blocks.isEmpty()) blocks = (0 until arr.length()).map { arr.getJSONObject(it) }.filter { it.optString("label").isNotEmpty() }.map { Block(it.getString("label"), it.optString("value")) } }
            if (blocks.isEmpty()) a.optJSONArray("block_ids")?.let { ids -> blocks = (0 until ids.length()).mapNotNull { byId[ids.getString(it)] }.map { Block(it.optString("label"), it.optString("value")) } }
            if (blocks.isEmpty()) a.optJSONObject("memory")?.let { m -> blocks = fromMap(m.optJSONObject("memory") ?: m.optJSONObject("blocks") ?: m) }
            if (blocks.isEmpty() && agents.size == 1) blocks = (0 until top.length()).map { top.getJSONObject(it) }.filter { it.optString("label").isNotEmpty() }.map { Block(it.getString("label"), it.optString("value")) }
            if (blocks.isEmpty()) continue
            out.add(write(c, a.optString("name").ifEmpty { "Imported agent" }, blocks, taken, (out.size + 2).toString()))
        }
        if (out.isEmpty()) throw IllegalArgumentException("No agent with memory blocks found in that file")
        return out
    }
}
