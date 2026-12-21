package com.chase.companion

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.FileObserver
import android.os.Handler
import android.os.Looper
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

/** Phone side of the cross-device sync. Mirrors desktop/server/agent-sync.js; repo layout companion/<agent>/... */
internal object AgentSync {
    private const val PREFS = "agent_sync"
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var observer: FileObserver? = null
    @Volatile var status = "Not synced yet"
    private val builtin = Regex("^(memory\\.md|cleared\\.json|history/\\d{4}-\\d{2}\\.jsonl)$")
    private val imported = Regex("^(blocks/[A-Za-z0-9_-][A-Za-z0-9._-]*\\.md|cleared\\.json|history/\\d{4}-\\d{2}\\.jsonl)$")
    private val slug = Regex("^[A-Za-z0-9_-][A-Za-z0-9._-]{0,60}$")

    fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    fun repo(c: Context) = prefs(c).getString("repo", null) ?: (if (OwnerAuth.isOwner(c)) "ChasePlank/roxanne-memory" else OwnerAuth.login(c)?.let { "$it/companion-memory" } ?: "")
    /** A token typed in Settings wins; otherwise the GitHub sign-in (each account syncs to its own repo). */
    fun token(c: Context): String? = prefs(c).getString("token", null)?.trim()?.ifEmpty { null } ?: OwnerAuth.token(c)
    fun enabled(c: Context) = prefs(c).getBoolean("enabled", token(c) != null)
    /** null = built-in Roxanne, otherwise the slug of an imported agent. */
    fun activeAgent(c: Context): String? = prefs(c).getString("agent", null)?.takeIf { slug.matches(it) }
    fun agentRoot(c: Context, agent: String?) = if (agent == null) File(c.filesDir, "letta") else File(File(c.filesDir, "agents"), agent)

    private val parse: (String) -> Pair<String, Double>? = { raw ->
        try { val o = JSONObject(raw); Pair(if (o.has("id")) o.get("id").toString() else "", o.optDouble("ts", 0.0).let { if (it.isNaN()) 0.0 else it }) } catch (e: Exception) { null }
    }

    internal class Disk(val root: File, val pattern: Regex) : AgentSyncCore.Files {
        private fun f(p: String): File { require(pattern.matches(p)) { "Refusing path $p" }; return File(root, p) }
        override fun list(): List<String> = root.walkTopDown().filter { it.isFile }.map { it.relativeTo(root).path.replace(File.separatorChar, '/') }.filter { pattern.matches(it) }.toList()
        override fun read(path: String): String? = try { f(path).takeIf { it.isFile }?.readText() } catch (e: Exception) { null }
        override fun write(path: String, text: String) { require(text.length <= 1_000_000); val t = f(path); t.parentFile?.mkdirs(); t.writeText(text) }
    }

    private class Gh(val repo: String, val token: String, val prefix: String, val pattern: Regex) : AgentSyncCore.Remote {
        private val shas = HashMap<String, String>()
        private fun call(method: String, url: String, body: JSONObject? = null): JSONObject? {
            val h = URL("https://api.github.com$url").openConnection() as HttpURLConnection
            h.connectTimeout = 10000; h.readTimeout = 20000; h.requestMethod = method; h.instanceFollowRedirects = false
            h.setRequestProperty("Authorization", "Bearer $token"); h.setRequestProperty("Accept", "application/vnd.github+json")
            try {
                if (body != null) { h.doOutput = true; h.setRequestProperty("Content-Type", "application/json"); h.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) } }
                val code = h.responseCode
                if (code == 409 || (code == 422 && method == "PUT")) throw AgentSyncCore.SyncConflict("HTTP $code")
                if (code == 404) return null
                val text = (if (code in 200..299) h.inputStream else h.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty()
                if (code !in 200..299) throw java.io.IOException("GitHub $method -> $code: ${text.take(160)}")
                return if (text.isBlank()) JSONObject() else JSONObject(text)
            } finally { h.disconnect() }
        }
        private fun enc(p: String) = (prefix + p).split("/").joinToString("/") { URLEncoder.encode(it, "UTF-8").replace("+", "%20") }
        override fun list(): List<String> {
            val info = call("GET", "/repos/$repo") ?: throw java.io.IOException("Sync repo not found or token lacks access")
            val tree = call("GET", "/repos/$repo/git/trees/${URLEncoder.encode(info.getString("default_branch"), "UTF-8")}?recursive=1") ?: return emptyList()
            val arr = tree.optJSONArray("tree") ?: return emptyList(); val out = ArrayList<String>()
            for (i in 0 until arr.length()) { val e = arr.getJSONObject(i); val p = e.optString("path"); if (e.optString("type") == "blob" && p.startsWith(prefix) && pattern.matches(p.removePrefix(prefix))) out.add(p.removePrefix(prefix)) }
            return out
        }
        override fun get(path: String): String? {
            val j = call("GET", "/repos/$repo/contents/${enc(path)}") ?: run { shas.remove(path); return null }
            shas[path] = j.optString("sha")
            return String(Base64.decode(j.optString("content").replace("\n", ""), Base64.DEFAULT), Charsets.UTF_8)
        }
        override fun put(path: String, text: String, message: String) {
            val b = JSONObject().put("message", message).put("content", Base64.encodeToString(text.toByteArray(Charsets.UTF_8), Base64.NO_WRAP))
            shas[path]?.let { b.put("sha", it) }
            call("PUT", "/repos/$repo/contents/${enc(path)}", b)?.optJSONObject("content")?.optString("sha")?.let { shas[path] = it }
        }
    }

    /** Remote agent folders under companion/ (so the phone can pick up agents the desktop imported). */
    private fun remoteAgents(repo: String, token: String): List<String> = try {
        val all = Gh(repo, token, "companion/", Regex(".*"))
        // list() filters by the pattern relative to the prefix; slugs are the first path segment.
        all.list().map { it.substringBefore('/') }.filter { slug.matches(it) && it != "roxanne" }.distinct()
    } catch (e: Exception) { emptyList() }

    fun syncNow(c: Context, done: ((String) -> Unit)? = null) {
        val app = c.applicationContext
        io.execute {
            val msg = try {
                val t = token(app); if (!enabled(app) || t == null) "Sync is off or has no token" else {
                    val repo = repo(app); var files = 0; var pushed = 0; var pulled = 0; var conflicts = 0
                    val agents = listOf<String?>(null) + (prefs(app).getStringSet("agents", emptySet())!!.filter { slug.matches(it) } + remoteAgents(repo, t)).distinct()
                    for (a in agents) {
                        val key = a ?: "roxanne"; val pat = if (a == null) builtin else imported; val root = agentRoot(app, a)
                        val dk = Disk(root, pat); val r = AgentSyncCore.syncAll(dk, Disk(File(root, ".syncbase"), pat), Gh(repo, t, "companion/$key/", pat), "phone", parse, 3) { p -> ChatSync.clearedAt(dk, p) }
                        files += r.files; pushed += r.pushed; pulled += r.pulled; conflicts += r.conflicts
                        if (a != null) prefs(app).edit().putStringSet("agents", (prefs(app).getStringSet("agents", emptySet())!! + a)).apply()
                    }
                    // Chats for every other character, so a conversation matches on every device.
                    val cr = ChatSync.chatsRoot(app); cr.mkdirs(); val cp = ChatSync.pattern; val cb = File(app.filesDir, "chars-syncbase")
                    val ck = Disk(cr, cp); val chats = AgentSyncCore.syncAll(ck, Disk(cb, cp), Gh(repo, t, "companion/chats/", cp), "phone", parse, 3) { p -> ChatSync.clearedAt(ck, p) }
                    files += chats.files; pushed += chats.pushed; pulled += chats.pulled; conflicts += chats.conflicts
                    // Node calibration is shared by every agent and both devices (newest edit wins).
                    try { CalibrationShare.export(app) } catch (e: Exception) { }
                    val sr = CalibrationShare.root(app); val sp = CalibrationShare.sharedPattern
                    val cal = AgentSyncCore.syncAll(Disk(sr, sp), Disk(File(sr, ".syncbase"), sp), Gh(repo, t, "companion/_shared/", sp), "phone", parse)
                    files += cal.files; pushed += cal.pushed; pulled += cal.pulled
                    CalibrationShare.load(app)
                    "Synced $files files ($pushed sent, $pulled received" + (if (conflicts > 0) ", $conflicts overlapping edits kept both ways" else "") + ")"
                }
            } catch (e: Exception) { "Sync failed: " + (e.message ?: e.javaClass.simpleName).replace(Regex("(ghp_|github_pat_)\\w+"), "***") }
            status = msg; done?.let { cb -> main.post { cb(msg) } }
        }
    }

    /** Sync soon (used after a chat message is written). */
    fun later(c: Context, delayMs: Long) { val app = c.applicationContext; main.post { schedule(app, delayMs) } }
    private var debounce: Runnable? = null
    private fun schedule(c: Context, delayMs: Long) { debounce?.let { main.removeCallbacks(it) }; debounce = Runnable { syncNow(c) }.also { main.postDelayed(it, delayMs) } }

    /** Called once per process (from SyncInitProvider): sync at startup, after local memory/history writes, and every 15 minutes. */
    fun start(c: Context) {
        val app = c.applicationContext
        if (observer != null) return
        File(app.filesDir, "letta/history").mkdirs()
        CalibrationShare.load(app)
        val watch = object : FileObserver(File(app.filesDir, "letta"), CLOSE_WRITE or MOVED_TO) {
            override fun onEvent(event: Int, path: String?) { if (path == "memory.md") main.post { schedule(app, 5000) } }
        }
        val watchHist = object : FileObserver(File(app.filesDir, "letta/history"), CLOSE_WRITE or MOVED_TO) {
            override fun onEvent(event: Int, path: String?) { main.post { schedule(app, 5000) } }
        }
        watch.startWatching(); watchHist.startWatching(); observer = watch; histObserver = watchHist
        schedule(app, 3000)
        val tick = object : Runnable { override fun run() { syncNow(app); main.postDelayed(this, 15 * 60 * 1000L) } }
        main.postDelayed(tick, 15 * 60 * 1000L)
    }
    private var histObserver: FileObserver? = null

    /** Appends one chat message to this device's history file (merged across devices by id). */
    fun appendHistory(c: Context, agent: String?, role: String, content: String) {
        try {
            val ts = System.currentTimeMillis(); val cal = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC")); cal.timeInMillis = ts
            val f = File(agentRoot(c, agent), "history/%04d-%02d.jsonl".format(cal.get(java.util.Calendar.YEAR), cal.get(java.util.Calendar.MONTH) + 1))
            f.parentFile?.mkdirs()
            val id = java.lang.Long.toString(ts, 36) + "-" + java.lang.Long.toString((Math.random() * 2e9).toLong(), 36)
            f.appendText(JSONObject().put("id", id).put("ts", ts).put("role", role).put("content", content.take(8000)).toString() + "\n")
        } catch (e: Exception) { }
    }

    /** Last [n] messages across devices, oldest first. */
    fun recentHistory(c: Context, agent: String?, n: Int = 12): List<Pair<String, String>> {
        val dir = File(agentRoot(c, agent), "history"); val out = ArrayList<Pair<String, String>>()
        val files = dir.listFiles { f -> Regex("^\\d{4}-\\d{2}\\.jsonl$").matches(f.name) }?.sortedBy { it.name }?.takeLast(2) ?: return out
        for (f in files) for (l in f.readLines()) try { val o = JSONObject(l); val r = o.optString("role"); if (r == "user" || r == "assistant") out.add(r to o.getString("content")) } catch (e: Exception) { }
        return out.takeLast(n)
    }
}

/** Starts sync as soon as the app process starts (providers initialise before Application.onCreate). Also pre-creates the
 *  listening notification channel as MIN importance so the always-on indicator is silent and collapsed. */
class SyncInitProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        val c = context ?: return true
        try {
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                val m = c.getSystemService(android.app.NotificationManager::class.java)
                if (m.getNotificationChannel("roxy_hands_free") == null) m.createNotificationChannel(android.app.NotificationChannel("roxy_hands_free", "Roxy listening", android.app.NotificationManager.IMPORTANCE_MIN).apply { setShowBadge(false); description = "Silent indicator while Roxy listens for her name" })
            }
            AgentSync.start(c)
        } catch (e: Exception) { }
        return true
    }
    override fun query(u: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
    override fun getType(u: Uri): String? = null
    override fun insert(u: Uri, v: ContentValues?): Uri? = null
    override fun delete(u: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(u: Uri, v: ContentValues?, s: String?, a: Array<out String>?) = 0
}
