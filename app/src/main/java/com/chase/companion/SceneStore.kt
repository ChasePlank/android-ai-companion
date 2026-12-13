package com.chase.companion

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** The scene behind a character (same format as desktop/shared/scene.js): a backdrop and a few props, stored per character in files/scenes/<name>.json. */
internal object SceneStore {
    val kinds = listOf("box", "sphere", "cylinder", "cone", "panel")
    private fun slug(n: String) = n.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(60).ifEmpty { "x" }
    private fun file(c: Context, n: String) = File(File(c.filesDir, "scenes").apply { mkdirs() }, slug(n) + ".json")
    private fun num(v: Double, lo: Double, hi: Double, d: Double) = if (v.isNaN()) d else v.coerceIn(lo, hi)
    private fun hex(s: String?, d: String) = if (s != null && Regex("^#[0-9a-fA-F]{6}$").matches(s)) s.lowercase() else d

    fun default(): JSONObject = JSONObject("""{"v":1,"bg":{"kind":"gradient","c1":"#1b2a41","c2":"#324a5f","angle":180,"image":null},"floor":{"on":true,"color":"#22303f"},"props":[]}""")

    /** Same rules as the desktop's sanitizeScene: clamp, drop unknown shapes, refuse non-image data. */
    fun clean(x: JSONObject?): JSONObject {
        val d = default(); if (x == null) return d
        val b = x.optJSONObject("bg") ?: JSONObject(); var kind = b.optString("kind").takeIf { it in listOf("color", "gradient", "image") } ?: "gradient"
        val img = b.optString("image", "").takeIf { it.length <= 1_500_000 && Regex("^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$").matches(it) }
        if (kind == "image" && img == null) kind = "color"
        val out = JSONObject().put("v", 1).put("bg", JSONObject().put("kind", kind).put("c1", hex(b.optString("c1"), "#1b2a41")).put("c2", hex(b.optString("c2"), "#324a5f")).put("angle", num(b.optDouble("angle", 180.0), 0.0, 360.0, 180.0)).put("image", img ?: JSONObject.NULL))
            .put("floor", JSONObject().put("on", x.optJSONObject("floor")?.optBoolean("on", true) ?: true).put("color", hex(x.optJSONObject("floor")?.optString("color"), "#22303f")))
        val props = JSONArray(); val seen = HashSet<String>(); val src = x.optJSONArray("props") ?: JSONArray()
        for (i in 0 until src.length()) {
            val p = src.optJSONObject(i) ?: continue; if (props.length() >= 40 || p.optString("kind") !in kinds) continue
            var id = p.optString("id").replace(Regex("[^a-zA-Z0-9_-]"), "").take(24).ifEmpty { "p${props.length() + 1}" }; while (!seen.add(id)) id += "x"
            props.put(JSONObject().put("id", id).put("kind", p.optString("kind")).put("color", hex(p.optString("color"), "#c0392b")).put("x", num(p.optDouble("x", 0.0), -3.0, 3.0, 0.0)).put("y", num(p.optDouble("y", 0.0), 0.0, 3.0, 0.0)).put("z", num(p.optDouble("z", 0.0), -3.0, 3.0, 0.0)).put("s", num(p.optDouble("s", 1.0), 0.1, 3.0, 1.0)).put("r", num(p.optDouble("r", 0.0), 0.0, 360.0, 0.0)))
        }
        return out.put("props", props)
    }
    fun has(c: Context, n: String) = file(c, n).exists()
    fun load(c: Context, n: String): JSONObject = try { clean(JSONObject(file(c, n).readText())) } catch (e: Exception) { default() }
    fun save(c: Context, n: String, s: JSONObject) { file(c, n).writeText(clean(s).toString()) }

    /** The backdrop as a drawable, or null when this character has no saved scene. */
    fun backdrop(c: Context, n: String): Drawable? {
        if (!has(c, n)) return null
        val b = load(c, n).getJSONObject("bg")
        if (b.getString("kind") == "image") try { val bytes = Base64.decode(b.getString("image").substringAfter(","), Base64.DEFAULT); BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { return BitmapDrawable(c.resources, it) } } catch (e: Exception) { }
        val c1 = Color.parseColor(b.getString("c1"))
        if (b.getString("kind") != "gradient") return GradientDrawable().apply { setColor(c1) }
        val a = b.optDouble("angle", 180.0)
        val o = when { a < 45 -> GradientDrawable.Orientation.BOTTOM_TOP; a < 135 -> GradientDrawable.Orientation.LEFT_RIGHT; a < 225 -> GradientDrawable.Orientation.TOP_BOTTOM; else -> GradientDrawable.Orientation.RIGHT_LEFT }
        return GradientDrawable(o, intArrayOf(c1, Color.parseColor(b.getString("c2"))))
    }

    /** A picked picture shrunk to 1280 px wide and stored as a JPEG data URL (same as the desktop). */
    fun imageData(c: Context, uri: android.net.Uri): String? = try {
        val bm = c.contentResolver.openInputStream(uri)!!.use { BitmapFactory.decodeStream(it) }
        val k = minOf(1f, 1280f / bm.width); val sm = Bitmap.createScaledBitmap(bm, (bm.width * k).toInt().coerceAtLeast(1), (bm.height * k).toInt().coerceAtLeast(1), true)
        val o = java.io.ByteArrayOutputStream(); sm.compress(Bitmap.CompressFormat.JPEG, 82, o); "data:image/jpeg;base64," + Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP)
    } catch (e: Exception) { null }
}
