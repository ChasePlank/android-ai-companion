package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.security.MessageDigest

/**
 * Shares node calibration with the desktop app. The phone's node screen keeps profiles in SharedPreferences
 * (model_node_calibration_v1, keys like "v1:<file>:<sha>:<layout>"); the desktop keeps one JSON file per model. This converts the
 * phone's profiles into the desktop's format (filesDir/shared/calibration/<file>.json, synced through the private repo, newest
 * edit wins) and loads the shared limits so the agent's movements respect them. Same reading rules as desktop/shared/calibration.js fromPhone.
 */
internal object CalibrationShare {
    private val pat = Regex("^calibration/[A-Za-z0-9._%-]+\\.json$")
    val sharedPattern get() = pat
    fun root(c: Context) = File(c.filesDir, "shared")
    private fun nodeName(k: String) = k.replace(Regex("^\\d+:"), "")
    private fun triple(a: JSONArray?): JSONArray? = if (a != null && a.length() == 3 && (0 until 3).all { a.optDouble(it, Double.NaN).isFinite() }) a else null

    /** Converts every profile saved by the phone's node screen into the shared format. Returns file -> profile JSON (without updatedAt). */
    fun fromPrefs(c: Context): Map<String, JSONObject> {
        val out = LinkedHashMap<String, JSONObject>()
        for ((key, raw) in c.getSharedPreferences("model_node_calibration_v1", Context.MODE_PRIVATE).all) {
            val file = key.split(":").getOrNull(1)?.takeIf { it.isNotEmpty() } ?: continue
            val v = try { JSONObject(raw as? String ?: continue) } catch (e: Exception) { continue }
            val defaults = JSONObject(); val limits = JSONObject(); val labels = JSONObject()
            v.optJSONObject("defaults")?.let { d -> for (k in d.keys()) triple(d.optJSONArray(k))?.let { defaults.put(nodeName(k), it) } }
            v.optJSONObject("limits")?.let { l -> for (k in l.keys()) {
                val m = Regex("^(.*):([012])$").matchEntire(k) ?: continue; val r = l.optJSONArray(k) ?: continue
                if (r.length() != 2 || !r.optDouble(0, Double.NaN).isFinite() || !r.optDouble(1, Double.NaN).isFinite()) continue
                val n = nodeName(m.groupValues[1]); val arr = limits.optJSONArray(n) ?: JSONArray().put(JSONObject.NULL).put(JSONObject.NULL).put(JSONObject.NULL).also { limits.put(n, it) }
                arr.put(m.groupValues[2].toInt(), JSONArray().put(r.getDouble(0)).put(r.getDouble(1)))
            } }
            // Names given on the phone ("Name selected node / edit alias") travel as labels.
            v.optJSONObject("nodeAliases")?.let { a -> for (k in a.keys()) a.optString(k, "").trim().take(80).takeIf { it.isNotEmpty() }?.let { labels.put(nodeName(k), it) } }
            out[file] = JSONObject().put("defaults", defaults).put("limits", limits).put("labels", labels).put("orientation", triple(v.optJSONArray("orientation")) ?: JSONArray().put(0).put(0).put(0))
        }
        return out
    }

    private fun hash(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    /** Writes the phone's profiles into the shared folder, but only for profiles edited on the phone since the last export. */
    fun export(c: Context) {
        val p = c.getSharedPreferences("calibration_share", Context.MODE_PRIVATE)
        for ((file, prof) in fromPrefs(c)) {
            val enc = URLEncoder.encode(file, "UTF-8").replace("+", "%20"); val h = hash(prof.toString())
            if (p.getString("h:$enc", null) == h) continue
            val f = File(root(c), "calibration/$enc.json"); if (!pat.matches("calibration/$enc.json")) continue
            f.parentFile?.mkdirs()
            val out = JSONObject(prof.toString()).put("updatedAt", System.currentTimeMillis())
            // Names given on the desktop live in the same file: keep any the phone has not named itself.
            try { if (f.isFile) JSONObject(f.readText()).optJSONObject("labels")?.let { old -> val mine = out.optJSONObject("labels") ?: JSONObject().also { out.put("labels", it) }; for (k in old.keys()) if (!mine.has(k)) mine.put(k, old.getString(k)) } } catch (e: Exception) { }
            f.writeText(out.toString(2))
            p.edit().putString("h:$enc", h).apply()
        }
    }

    /** Loads the shared profile for the Roxanne rig and applies its per-axis limits to the agent's movements. */
    fun load(c: Context) {
        try {
            val f = File(root(c), "calibration/" + URLEncoder.encode("roxanne_wolf_security_breach.glb", "UTF-8") + ".json")
            val o = HashMap<String, DoubleArray>()
            if (f.isFile) JSONObject(f.readText()).optJSONObject("limits")?.let { l -> for (n in l.keys()) {
                val a = l.optJSONArray(n) ?: continue; val d = DoubleArray(6) { Double.NaN }
                for (i in 0 until 3) a.optJSONArray(i)?.let { r -> d[2 * i] = r.optDouble(0, Double.NaN); d[2 * i + 1] = r.optDouble(1, Double.NaN) }
                if (d.any { !it.isNaN() }) o[n] = d
            } }
            BodyControlCore.limitOverrides = o
        } catch (e: Exception) { }
    }
}
