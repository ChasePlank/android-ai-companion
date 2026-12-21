package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Keeps the main chat matching every other synced device. The chat stays in its local file for fast display; this mirrors each
 * message into the synced history (desktop/server/agent-sync.js layout) and folds messages that arrived from other devices back in.
 *   Roxanne:         <agent root>/history/<yyyy-mm>.jsonl          <->  companion/<agent>/history/...
 *   everyone else:   filesDir/chars/<slug>/history/<yyyy-mm>.jsonl <->  companion/chats/<slug>/history/...
 */
internal object ChatSync {
    val pattern = Regex("^(?!roxanne/)[a-z0-9][a-z0-9-]*/(cleared\\.json|history/\\d{4}-\\d{2}\\.jsonl)$")
    private val month = Regex("^\\d{4}-\\d{2}\\.jsonl$")

    fun slug(name: String) = name.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(60).ifEmpty { "character" }
    fun chatsRoot(c: Context) = File(c.filesDir, "chars")
    private fun dir(c: Context, name: String): File =
        if (slug(name) == "roxanne") File(AgentSync.agentRoot(c, AgentSync.activeAgent(c)), "history") else File(File(chatsRoot(c), slug(name)), "history")
    private fun root(c: Context, name: String) = dir(c, name).parentFile!!

    /** When this chat was last cleared on any device (cleared.json beside the history folder); 0 if never. */
    fun clearedAt(files: AgentSyncCore.Files, p: String): Long {
        val m = Regex("^(.*?)history/[^/]+$").find(p) ?: return 0L
        return try { JSONObject(files.read(m.groupValues[1] + "cleared.json") ?: return 0L).optLong("clearedAt", 0L) } catch (e: Exception) { 0L }
    }
    private fun markerTime(c: Context, name: String): Long = try { JSONObject(File(root(c, name), "cleared.json").readText()).optLong("clearedAt", 0L) } catch (e: Exception) { 0L }

    /** Clears this chat on every synced device: wipes the local synced history and leaves a marker that other devices apply. */
    fun clear(c: Context, name: String) {
        try {
            val now = System.currentTimeMillis(); dir(c, name).deleteRecursively(); root(c, name).mkdirs()
            File(root(c, name), "cleared.json").writeText(JSONObject().put("clearedAt", now).put("updatedAt", now).toString())
            AgentSync.later(c, 3000)
        } catch (e: Exception) { }
    }

    private fun idOf(m: JSONObject): String {
        m.optString("id").takeIf { it.isNotEmpty() }?.let { return it }
        val t = m.optLong("time", 0L)
        val id = "p" + java.lang.Long.toString(t, 36) + "-" + (m.optString("role") + m.optString("content")).hashCode().toUInt().toString(36)
        m.put("id", id); return id
    }
    private fun fileFor(d: File, ts: Long): File {
        val cal = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC")); cal.timeInMillis = ts
        return File(d, "%04d-%02d.jsonl".format(cal.get(java.util.Calendar.YEAR), cal.get(java.util.Calendar.MONTH) + 1))
    }
    private fun rows(d: File): List<JSONObject> {
        val out = ArrayList<JSONObject>()
        for (f in d.listFiles { x -> month.matches(x.name) }?.sortedBy { it.name } ?: return out) for (l in f.readLines()) try {
            val o = JSONObject(l); val r = o.optString("role"); if ((r == "user" || r == "assistant") && o.optString("content").isNotEmpty() && o.has("id")) out.add(o)
        } catch (e: Exception) { }
        return out
    }

    /** Saves one exchange line for [name] only (summon, "Hey <name>" and the chat screen all use this, so characters never share a history). */
    fun append(c: Context, name: String, role: String, content: String) {
        try {
            val d = dir(c, name.removePrefix("naked ")); d.mkdirs(); val ts = System.currentTimeMillis()
            val id = "p" + java.lang.Long.toString(ts, 36) + "-" + (role + content).hashCode().toUInt().toString(36)
            fileFor(d, ts).appendText(JSONObject().put("id", id).put("ts", ts).put("role", role).put("content", content.take(8000)).toString() + "\n")
            AgentSync.later(c, 4000)
        } catch (e: Exception) { }
    }
    /** The last [n] messages of [name]'s own chat, oldest first. */
    fun recent(c: Context, name: String, n: Int = 12): List<Pair<String, String>> =
        rows(dir(c, name.removePrefix("naked "))).sortedBy { it.optLong("ts") }.takeLast(n).map { it.getString("role") to it.getString("content") }

    /** Writes any local message the synced history doesn't have yet. Also remembers when the chat was cleared on this device. */
    fun mirror(c: Context, name: String, history: JSONArray) {
        try {
            if (history.length() == 0) { clear(c, name); return }
            val d = dir(c, name); d.mkdirs(); val have = rows(d).map { it.get("id").toString() }.toHashSet(); var added = false
            for (i in 0 until history.length()) {
                val m = history.getJSONObject(i); val role = m.optString("role"); val text = m.optString("content")
                if ((role != "user" && role != "assistant") || text.isEmpty()) continue
                val id = idOf(m); if (!have.add(id)) continue
                val ts = m.optLong("time", 0L).takeIf { it > 0 } ?: System.currentTimeMillis()
                fileFor(d, ts).appendText(JSONObject().put("id", id).put("ts", ts).put("role", role).put("content", text.take(8000)).toString() + "\n"); added = true
            }
            if (added) AgentSync.later(c, 4000)
        } catch (e: Exception) { }
    }

    /** The local chat plus anything other devices wrote, oldest first; null when nothing new arrived. */
    fun merged(c: Context, name: String, history: JSONArray): JSONArray? {
        try {
            val cleared = markerTime(c, name)
            val all = ArrayList<JSONObject>(); for (i in 0 until history.length()) all.add(history.getJSONObject(i))
            val kept = all.filter { cleared <= 0 || it.optLong("time", 0L) > cleared }; val dropped = kept.size != all.size
            val have = HashSet<String>(); kept.forEach { have.add(idOf(it)) }
            val fresh = rows(dir(c, name)).takeLast(500).filter { it.optLong("ts") > cleared && !have.contains(it.get("id").toString()) }
            if (fresh.isEmpty() && !dropped) return null
            all.clear(); all.addAll(kept)
            for (o in fresh) all.add(JSONObject().put("role", o.getString("role")).put("content", o.getString("content")).put("time", o.optLong("ts")).put("id", o.get("id").toString()))
            val out = JSONArray(); all.sortedBy { it.optLong("time", 0L) }.forEach { out.put(it) }; return out
        } catch (e: Exception) { return null }
    }
}
