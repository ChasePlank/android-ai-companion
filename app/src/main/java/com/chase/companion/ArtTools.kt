package com.chase.companion

import android.app.AlertDialog
import android.content.ContentValues
import android.content.Context
import android.graphics.BitmapFactory
import android.provider.MediaStore
import android.util.Base64
import android.widget.ImageView
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Art for the phone's agent (the desktop does the same in desktop/server/art.js). An "art director" step turns a short idea into a detailed prompt,
 * then one of three generators draws it: a free online one (no setup), your own Stable Diffusion WebUI, or an OpenAI-compatible image server.
 * The picture is saved in the app and in the gallery (Pictures/Alongside) and shown after the reply.
 */
internal object ArtTools {
    private const val NEG = "lowres, blurry, jpeg artifacts, watermark, signature, text, logo, cropped, out of frame, deformed, disfigured, bad anatomy, extra fingers, extra limbs, mutated hands, poorly drawn face, duplicate, ugly"
    private val marker = Regex("\\n?\\[image:([A-Za-z0-9._-]{5,80})\\]")
    private fun p(c: Context) = AgentBrain.prefs(c)
    fun enabled(c: Context) = p(c).getBoolean("art_enabled", true)

    fun strip(s: String) = marker.replace(s, "").trim()

    private fun director(c: Context, idea: String): Pair<String, String> {
        val fallback = "$idea, highly detailed, professional lighting, sharp focus" to ""
        return try {
            val body = JSONObject().put("model", AgentBrain.model(c)).put("stream", false).put("max_tokens", 300).put("temperature", 0.7)
                .put("messages", org.json.JSONArray()
                    .put(JSONObject().put("role", "system").put("content", "You are an art director writing prompts for an image generator. Turn the idea into ONE rich prompt: subject and action, setting, composition and framing, lighting, colour palette, mood, medium and style, level of detail. Keep every element asked for. Comma-separated phrases, 40 to 90 words. No text or watermarks in the picture unless asked. Output exactly two lines: \"PROMPT: ...\" and \"NEGATIVE: ...\"."))
                    .put(JSONObject().put("role", "user").put("content", idea.take(1500))))
            val h = URL(AgentBrain.baseUrl(c) + "/chat/completions").openConnection() as HttpURLConnection
            h.connectTimeout = 8000; h.readTimeout = 60000; h.requestMethod = "POST"; h.doOutput = true; h.setRequestProperty("Content-Type", "application/json")
            h.setRequestProperty("Authorization", "Bearer " + AgentBrain.prefs(c).getString("apiKey", "").orEmpty().ifEmpty { "anything" })
            try {
                h.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                if (h.responseCode !in 200..299) return fallback
                val txt = JSONObject(h.inputStream.bufferedReader().use { it.readText() }).getJSONArray("choices").getJSONObject(0).getJSONObject("message").optString("content", "").replace(Regex("<think>[\\s\\S]*?</think>"), "")
                val pr = Regex("PROMPT:\\s*([\\s\\S]*?)(?:\\n\\s*NEGATIVE:|$)", RegexOption.IGNORE_CASE).find(txt)?.groupValues?.get(1)?.replace(Regex("\\s+"), " ")?.trim()?.trim('"').orEmpty()
                val ng = Regex("NEGATIVE:\\s*([\\s\\S]*)$", RegexOption.IGNORE_CASE).find(txt)?.groupValues?.get(1)?.replace(Regex("\\s+"), " ")?.trim().orEmpty()
                if (pr.length >= 12) pr.take(1200) to ng.take(600) else fallback
            } finally { h.disconnect() }
        } catch (e: Exception) { fallback }
    }

    private fun readAll(h: HttpURLConnection): ByteArray = h.inputStream.use { it.readBytes() }
    private fun snap(v: Int, d: Int): Int { val n = Math.round(v / 64.0).toInt() * 64; return if (n in 256..2048) n else d }

    /** Draws one picture and returns the saved file name. Blocking; call off the main thread. */
    fun generate(c: Context, idea: String, widthIn: Int = 0, heightIn: Int = 0, negativeIn: String = ""): String {
        require(idea.trim().length >= 2) { "Describe what to draw" }
        val (prompt, dn) = director(c, idea.trim()); val neg = listOf(negativeIn, dn, NEG).filter { it.isNotBlank() }.joinToString(", ").take(900)
        val w = snap(widthIn, 1024); val hgt = snap(heightIn, 1024); val seed = (Math.random() * 2147483647).toInt()
        val provider = p(c).getString("art_provider", "pollinations") ?: "pollinations"; val base = (p(c).getString("art_url", "") ?: "").trim().trimEnd('/'); val model = (p(c).getString("art_model", "") ?: "").trim()
        val bytes: ByteArray; var ext = "png"
        when (provider) {
            "a1111" -> {
                require(base.isNotEmpty()) { "Set the Stable Diffusion address in Agent settings" }
                val body = JSONObject().put("prompt", prompt).put("negative_prompt", neg).put("width", w).put("height", hgt).put("steps", 30).put("cfg_scale", 6).put("sampler_name", "DPM++ 2M Karras").put("seed", seed)
                    .put("enable_hr", true).put("hr_scale", 1.5).put("hr_upscaler", "Latent").put("denoising_strength", 0.45)
                if (model.isNotEmpty()) body.put("override_settings", JSONObject().put("sd_model_checkpoint", model))
                val h = URL("$base/sdapi/v1/txt2img").openConnection() as HttpURLConnection
                h.connectTimeout = 10000; h.readTimeout = 600000; h.requestMethod = "POST"; h.doOutput = true; h.setRequestProperty("Content-Type", "application/json")
                try { h.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }; require(h.responseCode in 200..299) { "Stable Diffusion answered ${h.responseCode}" }
                    bytes = Base64.decode(JSONObject(h.inputStream.bufferedReader().use { it.readText() }).getJSONArray("images").getString(0), Base64.DEFAULT) } finally { h.disconnect() }
            }
            "openai" -> {
                require(base.isNotEmpty()) { "Set the image server address in Agent settings" }
                val body = JSONObject().put("prompt", prompt).put("n", 1).put("size", "${w}x$hgt").put("response_format", "b64_json"); if (model.isNotEmpty()) body.put("model", model)
                val h = URL("$base/images/generations").openConnection() as HttpURLConnection
                h.connectTimeout = 10000; h.readTimeout = 300000; h.requestMethod = "POST"; h.doOutput = true; h.setRequestProperty("Content-Type", "application/json")
                h.setRequestProperty("Authorization", "Bearer " + (p(c).getString("art_key", "") ?: "").ifEmpty { "anything" })
                try { h.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }; require(h.responseCode in 200..299) { "The image server answered ${h.responseCode}" }
                    val d = JSONObject(h.inputStream.bufferedReader().use { it.readText() }).getJSONArray("data").getJSONObject(0)
                    bytes = if (d.has("b64_json")) Base64.decode(d.getString("b64_json"), Base64.DEFAULT) else {
                        val x = URL(d.getString("url")).openConnection() as HttpURLConnection; try { readAll(x) } finally { x.disconnect() } } } finally { h.disconnect() }
            }
            else -> {
                val q = "width=$w&height=$hgt&seed=$seed&model=${URLEncoder.encode(model.ifEmpty { "flux" }, "UTF-8")}&nologo=true&private=true&enhance=false&safe=true"
                val h = URL("https://image.pollinations.ai/prompt/" + URLEncoder.encode(prompt.take(1500), "UTF-8").replace("+", "%20") + "?" + q).openConnection() as HttpURLConnection
                h.connectTimeout = 15000; h.readTimeout = 180000
                try { require(h.responseCode in 200..299) { "The image service answered ${h.responseCode}" }
                    val type = h.contentType.orEmpty(); require(type.contains("image")) { "The image service did not return a picture" }
                    ext = if (type.contains("png")) "png" else if (type.contains("webp")) "webp" else "jpg"; bytes = readAll(h) } finally { h.disconnect() }
            }
        }
        require(bytes.size > 500) { "The generator returned an empty picture" }
        val name = "${System.currentTimeMillis()}-${idea.lowercase().replace(Regex("[^a-z0-9]+"), "-").trim('-').take(40).ifEmpty { "art" }}.$ext"
        val dir = File(c.filesDir, "art").apply { mkdirs() }; File(dir, name).writeBytes(bytes)
        dir.listFiles()?.sortedByDescending { it.name }?.drop(100)?.forEach { it.delete() }
        try { // also into the gallery
            val v = ContentValues().apply { put(MediaStore.Images.Media.DISPLAY_NAME, name); put(MediaStore.Images.Media.MIME_TYPE, if (ext == "png") "image/png" else if (ext == "webp") "image/webp" else "image/jpeg"); put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Alongside") }
            c.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v)?.let { u -> c.contentResolver.openOutputStream(u)?.use { it.write(bytes) } }
        } catch (e: Exception) { /* the in-app copy still exists */ }
        return name
    }

    /** Shows any picture named in a reply. Call on the main thread. */
    fun show(a: android.app.Activity, reply: String) {
        for (m in marker.findAll(reply)) {
            val f = File(File(a.filesDir, "art"), m.groupValues[1]); if (!f.isFile) continue
            val bmp = BitmapFactory.decodeFile(f.path) ?: continue
            AlertDialog.Builder(a).setView(ImageView(a).apply { setImageBitmap(bmp); adjustViewBounds = true; setPadding(12, 12, 12, 12) }).setPositiveButton("Close", null).show()
        }
    }
}
