package com.chase.companion

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.Gravity
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.util.concurrent.Executors

/** The panel that appears when Roxy is summoned (assistant gesture, tile, or ASSIST intent). Text + tap-to-talk. */
class SummonActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var log: TextView
    private lateinit var scroll: ScrollView
    private lateinit var input: EditText
    private lateinit var mic: Button
    private var recognizer: SpeechRecognizer? = null
    private var busy = false
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private fun speakOn() = AgentBrain.prefs(this).getBoolean("speak", true)

    private fun initTts() {
        tts = TextToSpeech(applicationContext) { r -> main.post {
            if (isDestroyed || r != TextToSpeech.SUCCESS) return@post
            val v = tts?.voices?.filter { !it.isNetworkConnectionRequired && it.locale.language == "en" && !it.features.orEmpty().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) }?.minByOrNull { it.name }
            if (v != null) ttsReady = tts?.setVoice(v) == TextToSpeech.SUCCESS
            if (!ttsReady) { val l = tts?.setLanguage(java.util.Locale.US); ttsReady = l != null && l != TextToSpeech.LANG_MISSING_DATA && l != TextToSpeech.LANG_NOT_SUPPORTED }
        } }
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) { if (id != null) SpeechJawState.started(id) }
            override fun onDone(id: String?) { SpeechJawState.finished(id) }
            @Deprecated("required override") override fun onError(id: String?) { SpeechJawState.finished(id) }
            override fun onError(id: String?, code: Int) { SpeechJawState.finished(id) }
            override fun onStop(id: String?, interrupted: Boolean) { SpeechJawState.finished(id) }
        })
    }

    /** Ordinary phone voice (Roxy's RVC voice isn't on the phone). Stops any earlier line first. */
    private fun speak(text: String) {
        if (speakOn() && text.isNotBlank() && text != "…" && RoxyVoice.wanted(this) && AgentSync.activeAgent(this).let { it == null || it.contains("roxanne", true) }) { // her converted voice, served by the desktop app
            val id = SpeechJawState.prepare()
            RoxyVoice.speak(this, text, onStart = { SpeechJawState.started(id) }, onDone = { SpeechJawState.finished(id) },
                onFail = { main.post { if (!ttsReady || tts?.speak(text.take(3500), TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) SpeechJawState.finished(id) } })
            return
        }
        if (!speakOn() || !ttsReady || text.isBlank() || text == "…") return
        val id = SpeechJawState.prepare()
        if (tts?.speak(text.take(3500), TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) SpeechJawState.finished(id)
    }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val d = resources.displayMetrics.density
        val panel = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((16 * d).toInt(), (16 * d).toInt(), (16 * d).toInt(), (16 * d).toInt()); setBackgroundColor(0xF2201A24.toInt()) }
        log = TextView(this).apply { setTextColor(0xFFFFFFFF.toInt()); textSize = 16f; setTextIsSelectable(true); text = "Roxy is here. Type or tap the mic." }
        scroll = ScrollView(this).apply { addView(log) }
        input = EditText(this).apply { hint = "Talk to Roxy…"; setTextColor(0xFFFFFFFF.toInt()); setHintTextColor(0x99FFFFFF.toInt()); imeOptions = EditorInfo.IME_ACTION_SEND; setSingleLine(false); maxLines = 4
            setOnEditorActionListener { _, a, _ -> if (a == EditorInfo.IME_ACTION_SEND) { send(); true } else false } }
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        mic = Button(this).apply { text = "🎤"; setOnClickListener { listen() } }
        row.addView(input, LinearLayout.LayoutParams(0, -2, 1f)); row.addView(mic)
        row.addView(Button(this).apply { text = "Send"; setOnClickListener { send() } })
        val bottom = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END }
        bottom.addView(Button(this).apply { text = if (speakOn()) "🔊" else "🔇"; setOnClickListener { val on = !speakOn(); AgentBrain.prefs(this@SummonActivity).edit().putBoolean("speak", on).apply(); text = if (on) "🔊" else "🔇"; if (!on) tts?.stop() } })
        bottom.addView(Button(this).apply { text = "Settings"; setOnClickListener { startActivity(Intent(this@SummonActivity, AgentSettingsActivity::class.java)) } })
        bottom.addView(Button(this).apply { text = "Close"; setOnClickListener { finish() } })
        panel.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f)); panel.addView(row); panel.addView(bottom)
        SceneStore.backdrop(this, CompanionCue.name)?.let { panel.background = it }
        setContentView(panel)
        window.setGravity(Gravity.BOTTOM)
        window.setLayout(-1, (resources.displayMetrics.heightPixels * 0.6).toInt())
        runCatching { FloatingAvatarOverlay.show(this) }
        initTts()
        if (intent?.getBooleanExtra("listen", false) == true) listen()
    }

    private fun append(who: String, text: String) { log.append("\n\n$who: $text"); scroll.post { scroll.fullScroll(android.view.View.FOCUS_DOWN) } }

    /** Called on the worker thread: shows what the agent wants to change and waits (max 5 minutes) for Allow. No answer = deny. */
    private val approver = PhoneTools.Approver { tool, summary ->
        val latch = java.util.concurrent.CountDownLatch(1); val ok = java.util.concurrent.atomic.AtomicBoolean(false)
        main.post {
            if (isFinishing) latch.countDown() else android.app.AlertDialog.Builder(this).setTitle("Roxy wants to change something ($tool)").setMessage(summary.take(3000))
                .setPositiveButton("Allow") { _, _ -> ok.set(true); latch.countDown() }.setNegativeButton("Deny") { _, _ -> latch.countDown() }
                .setOnCancelListener { latch.countDown() }.show()
        }
        latch.await(5, java.util.concurrent.TimeUnit.MINUTES) && ok.get()
    }

    private fun send() {
        val t = input.text.toString().trim(); if (t.isEmpty() || busy) return
        input.setText(""); append("You", t); busy = true; val mark = log.length()
        // Animated "thinking" line so it never looks frozen; tool names are listed under it while she works.
        val used = StringBuilder(); var dots = 0
        val tick = object : Runnable { override fun run() { if (!busy) return; dots = (dots + 1) % 4; log.text = log.text.toString().take(mark) + "\n\nRoxy is thinking" + ".".repeat(dots) + used; main.postDelayed(this, 450) } }
        main.post(tick)
        worker.execute {
            val r = try { AgentBrain.reply(this, t, approver) { tool -> main.post { used.append("\n[using $tool]") } } } catch (e: Exception) { "I couldn't reach my model: ${e.message}" }
            main.post { busy = false; log.text = log.text.toString().take(mark); append("Roxy", ArtTools.strip(r)); ArtTools.show(this, r); speak(ArtTools.strip(r)); AgentSync.syncNow(this) }
        }
    }

    private fun listen() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 7); return }
        if (android.os.Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) { append("Roxy", "On-device speech recognition isn't available here, so please type."); return }
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(this).also { r ->
            r.setRecognitionListener(object : RecognitionListener {
                override fun onResults(b: Bundle?) { val t = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty(); mic.text = "🎤"; if (t.isNotBlank()) { input.setText(t); send() } }
                override fun onError(e: Int) { mic.text = "🎤" }
                override fun onPartialResults(b: Bundle?) { b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let { input.setText(it) } }
                override fun onReadyForSpeech(p: Bundle?) { mic.text = "…" }
                override fun onBeginningOfSpeech() {}; override fun onRmsChanged(v: Float) {}; override fun onBufferReceived(b: ByteArray?) {}; override fun onEndOfSpeech() {}; override fun onEvent(t: Int, p: Bundle?) {}
            })
            r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM).putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true).putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true))
        }
    }
    override fun onRequestPermissionsResult(rc: Int, p: Array<out String>, r: IntArray) { super.onRequestPermissionsResult(rc, p, r); if (rc == 7 && r.firstOrNull() == PackageManager.PERMISSION_GRANTED) listen() }
    override fun onDestroy() { runCatching { recognizer?.destroy() }; runCatching { tts?.stop(); tts?.shutdown() }; worker.shutdownNow(); super.onDestroy() }
}
