package com.chase.companion

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView
import android.widget.AdapterView
import android.view.View

/** One screen for everything the phone agent needs: listening, assistant role, sync, model, tools. */
class AgentSettingsActivity : Activity() {
    private lateinit var syncStatus: TextView
    private lateinit var folders: TextView
    private var importOut: TextView? = null
    private var persOutView: TextView? = null
    private var pendingPersChar = "Roxanne"
    private val panel get() = (findViewById<ScrollView>(1)).getChildAt(0) as LinearLayout

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val d = resources.displayMetrics.density
        val p = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((16 * d).toInt(), (40 * d).toInt(), (16 * d).toInt(), (16 * d).toInt()) }
        setContentView(ScrollView(this).apply { id = 1; addView(p) })
        fun h(t: String) = p.addView(TextView(this).apply { text = t; textSize = 18f; setPadding(0, (18 * d).toInt(), 0, (4 * d).toInt()) })
        fun note(t: String) = p.addView(TextView(this).apply { text = t; textSize = 13f })
        fun field(label: String, value: String, secret: Boolean = false, save: (String) -> Unit): EditText {
            p.addView(TextView(this).apply { text = label })
            val e = EditText(this).apply { setText(value); setSingleLine(); if (secret) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                setOnFocusChangeListener { _, f -> if (!f) save(text.toString().trim()) } }
            p.addView(e); return e
        }
        fun button(t: String, a: () -> Unit) = p.addView(Button(this).apply { text = t; setOnClickListener { a() } })

        h("GitHub sign-in")
        val authStatus = TextView(this); p.addView(authStatus)
        val authBtn = Button(this); p.addView(authBtn)
        fun paintAuth(msg: String? = null) { authStatus.text = msg ?: if (OwnerAuth.signedIn(this)) "Signed in as ${OwnerAuth.login(this)}${if (OwnerAuth.isOwner(this)) " (owner)" else ""}." else if (OwnerAuth.configured()) "Not signed in. Roxanne's memory and your repos stay locked." else "Not signed in. This build has no GitHub sign-in set up yet."
            authBtn.text = if (OwnerAuth.signedIn(this)) "Sign out" else "Sign in with GitHub"; authBtn.isEnabled = OwnerAuth.signedIn(this) || OwnerAuth.configured() }
        authBtn.setOnClickListener {
            if (OwnerAuth.signedIn(this)) { OwnerAuth.signOut(this); paintAuth(); return@setOnClickListener }
            authBtn.isEnabled = false; authStatus.text = "Contacting GitHub…"
            Thread { try {
                val d = OwnerAuth.start()
                runOnUiThread { authStatus.text = "Enter code ${d.userCode} at ${d.uri}"; (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newPlainText("GitHub code", d.userCode)); startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(d.uri))) }
                OwnerAuth.await(this, d); runOnUiThread { paintAuth() }
            } catch (e: Exception) { runOnUiThread { paintAuth(e.message ?: "Sign-in failed"); authBtn.isEnabled = true } } }.start()
        }
        note("Signing in links your agents, memory and repos to your own GitHub account. The code is copied for you.")
        paintAuth()

        h("Roxy on your phone")
        button("Talk to Roxy now") { startActivity(Intent(this, SummonActivity::class.java)) }

        h("Always listening for “Hey Roxy”")
        val hf = getSharedPreferences("hands_free_options", MODE_PRIVATE)
        p.addView(Switch(this).apply { text = "Listen for her name (on-device, never sent anywhere)"; isChecked = hf.getBoolean("listening_enabled", false)
            setOnCheckedChangeListener { _, on -> hf.edit().putBoolean("listening_enabled", on).apply(); if (on) startListening() else stopService(Intent(this@AgentSettingsActivity, HandsFreeService::class.java)) } })
        note("While this is on Android requires a small notification. Roxy hides it as far as the system allows (silent, no icon bar alert). Say “Hey Roxy” or “Roxy” followed by your request. Android stops background microphone apps after a reboot, so reopen this screen once after restarting.")

        h("Summon with the assistant gesture")
        button("Choose Roxy as default assistant") { startActivity(Intent(Settings.ACTION_VOICE_INPUT_SETTINGS)) }
        note("Pick “Roxy” under Digital assistant app. Then your power-button or corner-swipe assistant gesture opens her. You can also add the “Roxy” Quick Settings tile.")

        h("Agent")
        val agents = listOf<String?>(null) + (AgentSync.prefs(this).getStringSet("agents", emptySet())!!.sorted())
        p.addView(Spinner(this).apply {
            adapter = ArrayAdapter(this@AgentSettingsActivity, android.R.layout.simple_spinner_dropdown_item, agents.map { it ?: "Roxanne (built-in)" })
            setSelection(agents.indexOf(AgentSync.activeAgent(this@AgentSettingsActivity)).coerceAtLeast(0))
            onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
                override fun onItemSelected(a: AdapterView<*>?, v: View?, i: Int, id: Long) { val s = agents[i]; if (s == null) AgentSync.prefs(this@AgentSettingsActivity).edit().remove("agent").apply() else AgentSync.prefs(this@AgentSettingsActivity).edit().putString("agent", s).apply() }
                override fun onNothingSelected(a: AdapterView<*>?) {}
            }
        })
        note("Imported Letta agents appear here after you import them on the desktop, turn on sync there, and tap Sync now below.")

        h("Import Letta agents")
        var impUrl = "http://"; var impKey = ""
        field("Letta server URL (one you run, e.g. http://192.168.1.5:8283)", impUrl) { impUrl = it }
        field("Server key (used once, not saved)", "", true) { impKey = it }
        val impOut = TextView(this); p.addView(impOut)
        fun report(r: Result<List<LettaImport.Imported>>) { runOnUiThread { impOut.text = r.fold({ l -> l.joinToString("\n") { "${it.name}: ${it.blocks} memory blocks" }.ifEmpty { "No agents found." } + "\nPick it under Agent, then Sync now." }, { "Import failed: ${it.message}" }) } }
        button("Import all agents from the server") { currentFocus?.clearFocus(); impOut.text = "Importing…"; val u = impUrl; val k = impKey; Thread { report(runCatching { LettaImport.fromServer(this, u, k) }) }.start() }
        button("Import an exported agent file (.af)") { startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 12) }
        note("Letta Cloud is not used. Imported agents get the same folder layout as on the desktop and sync with it.")
        importOut = impOut

        h("Personality & mood")
        val persOut = TextView(this); p.addView(persOut)
        var persChar = "Roxanne"
        fun persShow() { persOut.text = Personality.get(this, persChar)?.let { "Using your uploaded personality for $persChar: ${it.summary()}" } ?: "No uploaded personality for $persChar. Pick a .md / .txt file that describes who she is, or a .json character card. Optional front matter: name, baseline (a mood such as playful, calm, smug, tired), volatility (0.3 steady to 2 dramatic)." }
        val charBtn = Button(this).apply { text = "Character: $persChar (tap to change)"; setOnClickListener { val all = listOf("Roxanne", "Fexa", "Loona"); persChar = all[(all.indexOf(persChar) + 1) % all.size]; text = "Character: $persChar (tap to change)"; persShow() } }
        p.addView(charBtn)
        button("Upload a personality file") { pendingPersChar = persChar; startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 13) }
        h("Chat model")
        note("Bundled Qwen3-4B always works. Gemma 4 E2B is a more conversational model you download once (about 3 GB, so use Wi-Fi). Your chats and memories stay as they are when you switch.")
        val gemOut = TextView(this).apply { textSize = 13f }; val gemStop = java.util.concurrent.atomic.AtomicBoolean(false); val gemBusy = java.util.concurrent.atomic.AtomicBoolean(false)
        fun gemShow(extra: String = "") { gemOut.text = "In use: ${ChatModel.label(this)}. " + (if (ChatModel.installed(this)) "Gemma 4 E2B is downloaded (${ChatModel.size(this) / 1000000} MB)." else "Gemma 4 E2B is not downloaded.") + (if (extra.isEmpty()) "" else "\n$extra") }
        p.addView(gemOut); gemShow()
        button("Download Gemma 4 E2B") {
            if (ChatModel.installed(this)) { gemShow("Already downloaded."); return@button }
            if (!gemBusy.compareAndSet(false, true)) { gemShow("Already downloading."); return@button }
            gemStop.set(false); gemShow("Starting download...")
            Thread {
                val result = try { ChatModel.download(this, { m -> runOnUiThread { gemShow(m) } }) { gemStop.get() }; ChatModel.select(this, true); "Done. Gemma 4 E2B is now answering your chats." } catch (e: Exception) { e.message ?: e.javaClass.simpleName }
                gemBusy.set(false); runOnUiThread { gemShow(result) }
            }.start()
        }
        button("Pause download") { gemStop.set(true) }
        button("Use Gemma 4 E2B") { if (ChatModel.installed(this)) { ChatModel.select(this, true); OfflineAi.release(); gemShow("Switched to Gemma 4 E2B.") } else gemShow("Download it first.") }
        button("Use bundled Qwen3-4B") { ChatModel.select(this, false); OfflineAi.release(); gemShow("Switched to the bundled Qwen3-4B.") }
        button("Delete the Gemma download") { if (gemBusy.get()) gemShow("Pause the download first.") else { ChatModel.remove(this); OfflineAi.release(); gemShow("Gemma download deleted.") } }
        button("Research this character from the web") { startActivity(Intent(this, ResearchActivity::class.java).putExtra("char", persChar)) }
        field("Google search key (optional; DuckDuckGo is used without it)", AgentBrain.prefs(this).getString("googleKey", "").orEmpty(), true) { AgentBrain.prefs(this).edit().putString("googleKey", it.trim()).apply() }
        field("Google search engine ID (optional)", AgentBrain.prefs(this).getString("googleCx", "").orEmpty()) { AgentBrain.prefs(this).edit().putString("googleCx", it.trim()).apply() }
        button("Remove the uploaded personality") { Personality.delete(this, persChar); persShow() }
        persOut.also { persOutView = it }; persShow()
        note("Moods shift with how you talk, long silences and the time of day, and settle back to her baseline. They never change the relationship, and they pause during roleplay.")

        h("Listen to me (voice recognition)")
        val lp = AgentBrain.prefs(this)
        val lisOut = TextView(this)
        fun startListen() { if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) { requestPermissions(arrayOf(android.Manifest.permission.RECORD_AUDIO), 902); android.widget.Toast.makeText(this, "After allowing the microphone, turn this on again.", android.widget.Toast.LENGTH_LONG).show(); lp.edit().putBoolean("listen_enabled", false).apply(); return }
            stopService(Intent(this, HandsFreeService::class.java)); getSharedPreferences("hands_free_options", MODE_PRIVATE).edit().putBoolean("listening_enabled", false).apply() // one microphone user at a time
            try { startForegroundService(Intent(this, ListenService::class.java)) } catch (e: RuntimeException) { lp.edit().putBoolean("listen_enabled", false).apply(); lisOut.text = "Could not start: ${e.message}" } }
        p.addView(Switch(this).apply { text = "Let Roxy listen to me and learn about me (off by default)"; isChecked = lp.getBoolean("listen_enabled", false)
            setOnCheckedChangeListener { _, on -> lp.edit().putBoolean("listen_enabled", on).apply(); if (on) startListen() else stopService(Intent(this@AgentSettingsActivity, ListenService::class.java)) } })
        p.addView(Switch(this).apply { text = "Answer when I say her name first (\"Roxy, ...\"), using this same listening, so \"Hey Roxy\" is not needed"; isChecked = lp.getBoolean("listen_wake", true); setOnCheckedChangeListener { _, on -> lp.edit().putBoolean("listen_wake", on).apply() } })
        p.addView(Switch(this).apply { text = "When I talk with someone else, read both sides for context (other voices are never saved, only facts about me)"; isChecked = lp.getBoolean("listen_both", true); setOnCheckedChangeListener { _, on -> lp.edit().putBoolean("listen_both", on).apply() } })
        field("Speech-to-text address (blank = your model server's /audio/transcriptions)", lp.getString("listen_stt", "") ?: "") { v -> lp.edit().putString("listen_stt", v).apply() }
        field("Transcription model (blank = whisper-1)", lp.getString("listen_stt_model", "") ?: "") { v -> lp.edit().putString("listen_stt_model", v).apply() }
        p.addView(TextView(this).apply { text = "Voice match:  Strict ◄──► Loose" })
        p.addView(android.widget.SeekBar(this).apply { max = 21; progress = ((lp.getFloat("listen_thr", 1f) - 0.4f) * 10).toInt().coerceIn(0, 21)
            setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener { override fun onProgressChanged(b: android.widget.SeekBar?, v: Int, u: Boolean) { lp.edit().putFloat("listen_thr", 0.4f + v / 10f).apply() }; override fun onStartTrackingTouch(b: android.widget.SeekBar?) {}; override fun onStopTrackingTouch(b: android.widget.SeekBar?) {} }) })
        val vpCount = TextView(this); fun paintVp() { vpCount.text = "${ListenCore.prints(this).size} voice recording(s) saved" }; paintVp(); p.addView(vpCount)
        button("Add a recording of my voice (20 s)") { Thread { val e = VoiceEnroll.record(this, 20) { t -> runOnUiThread { lisOut.text = "Keep talking normally… ${t}s" } }; runOnUiThread { lisOut.text = e.ifEmpty { "Saved. Add more for a wider range of your voice." }; paintVp() } }.start() }
        button("Forget my voice") { ListenCore.clearPrints(this); paintVp(); lisOut.text = "Voice removed." }
        button("Show what Roxy has learned about me") { lisOut.text = ListenCore.details(this).ifBlank { "Nothing yet." } }
        button("Forget everything learned") { ListenCore.clearDetails(this); lisOut.text = "Forgotten." }
        p.addView(lisOut)
        note("Audio is turned into text by your speech-to-text server, then thrown away; only short facts are kept, and only on this phone. A conversation is read after a 90-second pause. Add several recordings (normal, quiet, tired); a new voice only needs to match one. Turning this on switches off the \"Hey Roxy\" on-device wake word, because only one can use the microphone.")

        h("Roxy's voice")
        val rv = AgentBrain.prefs(this)
        p.addView(Switch(this).apply { text = "Use Roxy's converted voice from my desktop (falls back to the phone voice when it is away)"; isChecked = rv.getBoolean("roxy_voice_on", false); setOnCheckedChangeListener { _, on -> rv.edit().putBoolean("roxy_voice_on", on).apply() } })
        field("Desktop address (shown in the desktop app: Settings > Roxanne voice)", rv.getString("roxy_voice_url", "") ?: "") { v -> rv.edit().putString("roxy_voice_url", v).apply() }
        field("Secret token", rv.getString("roxy_voice_token", "") ?: "", true) { v -> rv.edit().putString("roxy_voice_token", v).apply() }
        val rvOut = TextView(this)
        button("Test Roxy's voice") { Thread { try { val w = RoxyVoice.fetch(this, "Hello, it's me, Roxy.", null, 4000); runOnUiThread { rvOut.text = if (w == null) "Connected, but there was nothing to say." else "Connected (${w.size / 1024} KB of audio)." } } catch (e: Exception) { runOnUiThread { rvOut.text = "Could not reach it: ${e.message}" } } }.start() }
        p.addView(rvOut)
        note("The Roxy voice runs on your computer (Piper then RVC); the phone cannot run it by itself. Turn on \"Let my phone use this voice\" in the desktop app, then type its address and token here. Away from home it uses the normal phone voice.")

        h("Art")
        val ap = AgentBrain.prefs(this)
        p.addView(Switch(this).apply { text = "Let Roxy draw pictures"; isChecked = ap.getBoolean("art_enabled", true); setOnCheckedChangeListener { _, on -> ap.edit().putBoolean("art_enabled", on).apply() } })
        field("Generator: pollinations (free, no setup), a1111 (your Stable Diffusion WebUI) or openai", ap.getString("art_provider", "pollinations") ?: "pollinations") { v -> ap.edit().putString("art_provider", if (v in listOf("a1111", "openai")) v else "pollinations").apply() }
        field("Generator address (a1111: http://192.168.1.5:7860, openai: https://.../v1)", ap.getString("art_url", "") ?: "") { v -> ap.edit().putString("art_url", v).apply() }
        field("Model / checkpoint (optional)", ap.getString("art_model", "") ?: "") { v -> ap.edit().putString("art_model", v).apply() }
        field("API key (openai-style only)", ap.getString("art_key", "") ?: "", true) { v -> ap.edit().putString("art_key", v).apply() }
        note("Pictures are saved to Pictures/Alongside. The free option sends the prompt to image.pollinations.ai; your own Stable Diffusion keeps everything private and gives the best quality.")

        h("Sync with desktop")
        p.addView(Switch(this).apply { text = "Keep memory and chat history in sync"; isChecked = AgentSync.enabled(this@AgentSettingsActivity)
            setOnCheckedChangeListener { _, on -> AgentSync.prefs(this@AgentSettingsActivity).edit().putBoolean("enabled", on).apply() } })
        field("Private repo (owner/name)", AgentSync.repo(this)) { if (Regex("^[\\w.-]+/[\\w.-]+$").matches(it)) AgentSync.prefs(this).edit().putString("repo", it).apply() }
        field("GitHub token (contents read/write on that repo)", "", true) { if (it.isNotEmpty()) AgentSync.prefs(this).edit().putString("token", it).apply() }
        syncStatus = TextView(this).apply { text = AgentSync.status }; p.addView(syncStatus)
        button("Sync now") { currentFocus?.clearFocus(); syncStatus.text = "Syncing…"; AgentSync.syncNow(this) { syncStatus.text = it } }

        h("Model")
        field("Model server URL (OpenAI-compatible)", AgentBrain.baseUrl(this)) { if (it.startsWith("http")) AgentBrain.prefs(this).edit().putString("baseUrl", it).apply() }
        field("Model name", AgentBrain.model(this)) { if (it.isNotEmpty()) AgentBrain.prefs(this).edit().putString("model", it).apply() }
        field("API key (optional)", "", true) { if (it.isNotEmpty()) AgentBrain.prefs(this).edit().putString("apiKey", it).apply() }

        h("Tools (changes ask you first; no shell on the phone)")
        p.addView(Switch(this).apply { text = "Let the agent use tools"; isChecked = AgentBrain.toolsEnabled(this@AgentSettingsActivity)
            setOnCheckedChangeListener { _, on -> AgentBrain.prefs(this@AgentSettingsActivity).edit().putBoolean("tools", on).apply() } })
        folders = TextView(this); p.addView(folders); refreshFolders()
        button("Share a folder with the agent") { startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION), 11) }
        button("Stop sharing all folders") { AgentBrain.prefs(this).edit().remove("trees").apply(); refreshFolders() }
        field("GitHub token for reading repos (optional)", "", true) { if (it.isNotEmpty()) AgentBrain.prefs(this).edit().putString("githubToken", it).apply() }
        note("The phone agent can browse shared folders and read GitHub. It can't change files or run commands here; do coding edits and commits from the desktop app, where each one asks for approval.")
    }

    private fun refreshFolders() { folders.text = AgentBrain.trees(this).let { if (it.isEmpty()) "No folders shared." else "Shared: " + it.joinToString { u -> Uri.parse(u).lastPathSegment ?: u } } }

    private fun startListening() {
        val need = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) need.add(Manifest.permission.POST_NOTIFICATIONS)
        if (need.isNotEmpty()) requestPermissions(need.toTypedArray(), 21) else try { startForegroundService(Intent(this, HandsFreeService::class.java)) } catch (e: RuntimeException) { }
    }
    override fun onRequestPermissionsResult(rc: Int, p: Array<out String>, r: IntArray) { super.onRequestPermissionsResult(rc, p, r); if (rc == 21 && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startListening() }
    override fun onResume() { super.onResume(); PersistentListening.resume(this) }
    @Deprecated("fine for a settings screen") override fun onActivityResult(rc: Int, res: Int, data: Intent?) {
        super.onActivityResult(rc, res, data)
        val u = data?.data ?: return
        if (rc == 12 && res == RESULT_OK) { importOut?.text = "Importing…"; Thread { val r = runCatching { LettaImport.fromFile(this, contentResolver.openInputStream(u)!!.use { it.readBytes().take(30_000_000).toByteArray().toString(Charsets.UTF_8) }) }
            runOnUiThread { importOut?.text = r.fold({ l -> l.joinToString("\n") { "${it.name}: ${it.blocks} memory blocks" } + "\nPick it under Agent, then Sync now." }, { "Import failed: ${it.message}" }) } }.start(); return }
        if (rc == 13 && res == RESULT_OK) { val ch = pendingPersChar; val name = u.lastPathSegment.orEmpty()
            Thread { val r = runCatching { Personality.save(this, ch, Personality.parse(contentResolver.openInputStream(u)!!.use { it.readBytes().take(Personality.MAX_BYTES + 1).toByteArray().toString(Charsets.UTF_8) }, name)) }
                runOnUiThread { persOutView?.text = r.fold({ "Uploaded for $ch: ${Personality.get(this, ch)?.summary().orEmpty()}" }, { "Upload failed: ${it.message}" }) } }.start(); return }
        if (rc == 11 && res == RESULT_OK) { contentResolver.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            AgentBrain.prefs(this).edit().putStringSet("trees", AgentBrain.trees(this).toSet() + u.toString()).apply(); refreshFolders() }
    }
}
