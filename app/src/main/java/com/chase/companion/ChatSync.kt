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
    val pattern = Regex("^(?!roxanne/)[a-z0-9][a-z0-9-]*/history/\\d{4}-\\d{2}\\.jsonl$")
    private val month = Regex("^\\d{4}-\\d{2}\\.jsonl$")

    fun slug(name: String) = name.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(60).ifEmpty { "character" }
    fun chatsRoot(c: Context) = File(c.filesDir, "chars")
    private fun dir(c: Context, name: String): File =
        if (slug(name) == "roxanne") File(AgentSync.agentRoot(c, AgentSync.activeAgent(c)), "history") else File(File(chatsRoot(c), slug(name)), "history")
    private fun prefs(c: Context) = c.getSharedPreferences("chat_sync", Context.MODE_PRIVATE)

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

    /** Writes any local message the synced history doesn't have yet. Also remembers when the chat was cleared on this device. */
    fun mirror(c: Context, name: String, history: JSONArray) {
        try {
            if (history.length() == 0) { prefs(c).edit().putLong("cleared_" + slug(name), System.currentTimeMillis()).apply(); return }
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
            val cleared = prefs(c).getLong("cleared_" + slug(name), 0L)
            val have = HashSet<String>(); for (i in 0 until history.length()) have.add(idOf(history.getJSONObject(i)))
            val fresh = rows(dir(c, name)).takeLast(500).filter { it.optLong("ts") > cleared && !have.contains(it.get("id").toString()) }
            if (fresh.isEmpty()) return null
            val all = ArrayList<JSONObject>(); for (i in 0 until history.length()) all.add(history.getJSONObject(i))
            for (o in fresh) all.add(JSONObject().put("role", o.getString("role")).put("content", o.getString("content")).put("time", o.optLong("ts")).put("id", o.get("id").toString()))
            val out = JSONArray(); all.sortedBy { it.optLong("time", 0L) }.forEach { out.put(it) }; return out
        } catch (e: Exception) { return null }
    }
}
