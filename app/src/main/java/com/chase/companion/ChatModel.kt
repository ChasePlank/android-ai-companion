package com.chase.companion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Which model answers the main chat. Qwen3-4B is bundled in the app (always works). Gemma 4 E2B is an optional in-app download
 * (about 3 GB, too big to bundle in an APK); once downloaded and selected it answers instead. Gemma needs its own turn format,
 * so the ChatML prompt the app builds is converted here, whatever the patches put into it.
 */
internal object ChatModel {
    private val repos = listOf("ggml-org/gemma-4-E2B-it-GGUF", "unsloth/gemma-4-E2B-it-GGUF")
    private fun prefs(c: Context) = c.getSharedPreferences("chat_model", Context.MODE_PRIVATE)
    private fun dir(c: Context) = File(c.noBackupFilesDir, "offline-ai").apply { mkdirs() }
    private fun gguf(c: Context) = File(dir(c), "gemma-4-e2b-it.gguf")
    private fun partial(c: Context) = File(dir(c), "gemma-4-e2b-it.partial")
    private fun meta(c: Context) = File(dir(c), "gemma-4-e2b-it.json")

    fun installed(c: Context): Boolean = try {
        val m = JSONObject(meta(c).readText()); gguf(c).isFile && gguf(c).length() == m.getLong("bytes")
    } catch (e: Exception) { false }
    fun gemmaSelected(c: Context) = prefs(c).getString("model", "qwen") == "gemma" && installed(c)
    fun select(c: Context, gemma: Boolean) { prefs(c).edit().putString("model", if (gemma) "gemma" else "qwen").apply() }
    fun label(c: Context) = if (gemmaSelected(c)) "Gemma 4 E2B" else "Bundled Qwen3-4B"
    /** The downloaded Gemma file when it is selected, otherwise null (the bundled Qwen is prepared as before). */
    fun file(c: Context): File? = if (gemmaSelected(c)) gguf(c) else null
    fun size(c: Context): Long = try { JSONObject(meta(c).readText()).getLong("bytes") } catch (e: Exception) { 0L }
    fun remove(c: Context) { gguf(c).delete(); partial(c).delete(); meta(c).delete(); select(c, false) }

    // ---- prompt format ----

    private val block = Regex("<\\|im_start\\|>(system|user|assistant)\\n([\\s\\S]*?)<\\|im_end\\|>\\n?")
    /** Converts the ChatML prompt to Gemma 4's turn format when Gemma is selected; leaves it alone otherwise. */
    fun format(c: Context, chatml: String): String {
        if (!gemmaSelected(c)) return chatml
        val sb = StringBuilder("<bos>")
        for (m in block.findAll(chatml)) {
            val role = m.groupValues[1]
            val text = m.groupValues[2].replace("/no_think", "").replace(Regex("<think>\\s*</think>"), "").trim()
            if (text.isEmpty() && role != "system") continue
            sb.append("<|turn>").append(if (role == "assistant") "model" else role).append('\n').append(text).append("<turn|>\n")
        }
        // Generation prompt with the thinking channel closed, so replies are direct.
        sb.append("<|turn>model\n<|channel>thought\n<channel|>")
        return sb.toString()
    }

    // ---- download ----

    private fun get(url: String, range: Long = 0): HttpURLConnection = (URL(url).openConnection() as HttpURLConnection).apply {
        connectTimeout = 20000; readTimeout = 60000; instanceFollowRedirects = true
        setRequestProperty("User-Agent", "Alongside-app")
        if (range > 0) setRequestProperty("Range", "bytes=$range-")
    }
    private fun pick(files: JSONArray): JSONObject? {
        val list = (0 until files.length()).map { files.getJSONObject(it) }.filter {
            val n = it.optString("path"); n.endsWith(".gguf") && !n.contains("mmproj", true) && !n.contains("mtp", true) && !n.contains("assistant", true) && it.optJSONObject("lfs") != null
        }
        for (key in listOf("Q4_K_M", "Q4_K_S", "Q4_0", "Q4_K_XL", "Q3_K_M")) list.firstOrNull { it.getString("path").contains(key, true) }?.let { return it }
        return null
    }
    /** Total bytes of the file that would be downloaded, for the confirmation text; null when the lookup fails. */
    fun lookup(): Triple<String, String, Long>? {
        for (repo in repos) try {
            val c = get("https://huggingface.co/api/models/$repo/tree/main")
            if (c.responseCode !in 200..299) continue
            val f = pick(JSONArray(c.inputStream.bufferedReader().use { it.readText() })) ?: continue
            return Triple(repo, f.getString("path"), f.getLong("size"))
        } catch (e: Exception) { }
        return null
    }

    /** Blocking; run on a worker thread. Resumes a partial file, verifies SHA-256 against Hugging Face's published hash. */
    fun download(c: Context, progress: (String) -> Unit, cancelled: () -> Boolean) {
        var chosen: JSONObject? = null; var repo = ""
        for (r in repos) try {
            val t = get("https://huggingface.co/api/models/$r/tree/main")
            if (t.responseCode !in 200..299) continue
            chosen = pick(JSONArray(t.inputStream.bufferedReader().use { it.readText() })) ?: continue; repo = r; break
        } catch (e: Exception) { }
        val entry = chosen ?: throw IOException("Could not find the Gemma 4 E2B file. Check your internet connection and try again.")
        val name = entry.getString("path"); val size = entry.getLong("size"); val hash = entry.getJSONObject("lfs").getString("oid")
        check(hash.matches(Regex("[0-9a-f]{64}"))) { "Unexpected checksum from the model host" }
        check(android.os.StatFs(dir(c).path).availableBytes > size + 256L * 1024 * 1024) { "Not enough free storage: Gemma needs about ${size / 1000000000.0} GB." }
        val part = partial(c); val digest = MessageDigest.getInstance("SHA-256")
        var have = if (part.isFile) part.length().coerceAtMost(size) else 0L
        if (have > 0) part.inputStream().use { input -> val buf = ByteArray(1 shl 20); var left = have; while (left > 0) { val n = input.read(buf, 0, minOf(buf.size.toLong(), left).toInt()); if (n < 0) break; digest.update(buf, 0, n); left -= n } }
        if (have < size) {
            val conn = get("https://huggingface.co/$repo/resolve/main/$name", have)
            val code = conn.responseCode
            if (code == 200 && have > 0) { part.delete(); digest.reset(); have = 0 } // server ignored the range; start over
            else if (code != 200 && code != 206) throw IOException("Download failed (HTTP $code)")
            FileOutputStream(part, have > 0).use { out ->
                conn.inputStream.use { input ->
                    val buf = ByteArray(1 shl 20); var last = 0L
                    while (true) {
                        if (cancelled()) throw IOException("Download paused; tap Download again to resume.")
                        val n = input.read(buf); if (n < 0) break
                        out.write(buf, 0, n); digest.update(buf, 0, n); have += n
                        if (have - last >= 8L shl 20) { last = have; progress("Downloading Gemma 4 E2B: ${have / 1000000} / ${size / 1000000} MB") }
                    }
                    out.fd.sync()
                }
            }
        }
        check(have == size) { "Download incomplete (${have / 1000000} of ${size / 1000000} MB). Tap Download again to resume." }
        val actual = digest.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
        if (actual != hash) { part.delete(); throw IOException("The downloaded file failed its integrity check and was removed. Try again.") }
        check(part.renameTo(gguf(c))) { "Could not finish the download" }
        meta(c).writeText(JSONObject().put("bytes", size).put("sha256", hash).put("repo", repo).put("file", name).toString())
    }
}
