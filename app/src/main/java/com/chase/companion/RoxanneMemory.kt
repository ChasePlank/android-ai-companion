package com.chase.companion
import android.content.Context
import android.os.Looper
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** Roxanne's memory. Only model replies can change it; there is no user editing path. Synced to a private GitHub repo. */
internal object RoxanneMemory {
    private const val REPO = "ChasePlank/roxanne-memory"
    private const val PATH = "memory.md"
    private val io = Executors.newSingleThreadExecutor()
    private val tag = Regex("\\[REMEMBER:\\s*([^\\]\\n]{3,300})\\]")
    fun isRoxanne(name: String) = name == "Roxanne" || name == "Roxy"
    private fun file(c: Context) = File(c.filesDir, "letta/memory.md")
    private fun dirty(c: Context) = File(c.filesDir, "letta/memory.dirty")
    private fun token(c: Context): String? = try { c.assets.open("characters/letta/sync_token.txt").bufferedReader().use { it.readText() }.trim().ifEmpty { null } } catch (e: Exception) { null }

    /** Remote text wins; local "- " notes the remote lacks are appended, so notes from other devices are never lost. */
    private fun merge(remoteText: String, localText: String): String {
        val have = remoteText.lines().map { it.trim() }.toSet()
        val extra = localText.lines().map { it.trim() }.filter { it.startsWith("- ") && it !in have }.distinct()
        if (extra.isEmpty()) return remoteText
        return remoteText + (if (remoteText.endsWith("\n") || remoteText.isEmpty()) "" else "\n") + extra.joinToString("\n") + "\n"
    }

    /** Startup: pull what other devices wrote, merge it with the local file, and push anything the remote lacks. */
    fun startup(c: Context) { val app = c.applicationContext; io.execute { try {
        val f = file(app); f.parentFile?.mkdirs()
        val remote = remote(app)
        if (!f.isFile) { remote?.let { f.writeText(it.first) } }
        else if (remote != null) {
            val local = f.readText()
            val merged = merge(remote.first, local)
            if (merged != local) f.writeText(merged)
            if (merged != remote.first) { dirty(app).writeText("1"); push(app) } else dirty(app).delete()
        } else if (dirty(app).isFile) push(app)
    } catch (e: Exception) { } } }

    /** Extracts model-written tags, saves them, and returns the reply without the tags. */
    fun process(c: Context, name: String, reply: String): String {
        if (!isRoxanne(name)) return reply
        val text = AvatarActions.extract(reply)
        val notes = tag.findAll(text).map { it.groupValues[1].trim().replace(Regex("\\s+"), " ") }.distinct().take(3).toList()
        val clean = text.replace(tag, "").replace(Regex("[ \\t]+\\n"), "\n").trim()
        if (notes.isNotEmpty()) { val app = c.applicationContext; io.execute { try {
            val f = file(app); f.parentFile?.mkdirs()
            if (!f.isFile) f.writeText(remote(app)?.first ?: try { app.assets.open("characters/letta/memory.md").bufferedReader().use { it.readText() } } catch (e: Exception) { "" })
            val existing = f.readText()
            val fresh = notes.filter { !existing.contains(it) }
            if (fresh.isNotEmpty()) { f.appendText((if (existing.endsWith("\n") || existing.isEmpty()) "" else "\n") + fresh.joinToString("\n") { "- $it" } + "\n"); dirty(app).writeText("1"); push(app) }
        } catch (e: Exception) { } } }
        return clean.ifEmpty { text.trim() }
    }

    private fun open(t: String, method: String): HttpURLConnection = (URL("https://api.github.com/repos/$REPO/contents/$PATH").openConnection() as HttpURLConnection).apply {
        connectTimeout = 10000; readTimeout = 15000; requestMethod = method; instanceFollowRedirects = false
        setRequestProperty("Authorization", "Bearer $t"); setRequestProperty("Accept", "application/vnd.github+json")
    }
    private fun remote(c: Context): Pair<String, String>? {
        val t = token(c) ?: return null
        val h = open(t, "GET")
        return try { if (h.responseCode != 200) null else { val j = JSONObject(h.inputStream.bufferedReader().use { it.readText() })
            String(Base64.decode(j.getString("content").replace("\n", ""), Base64.DEFAULT), Charsets.UTF_8) to j.getString("sha") } } finally { h.disconnect() }
    }
    private fun push(c: Context) {
        val t = token(c) ?: return
        val sha = remote(c)?.second
        val body = JSONObject().put("message", "Roxanne memory update").put("content", Base64.encodeToString(file(c).readText().toByteArray(Charsets.UTF_8), Base64.NO_WRAP))
        if (sha != null) body.put("sha", sha)
        val h = open(t, "PUT"); h.doOutput = true
        try { h.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }; if (h.responseCode in 200..299) dirty(c).delete() } finally { h.disconnect() }
    }
}
