package com.chase.companion

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.IBinder
import kotlin.math.sqrt

/**
 * "Listen to me" (off by default; Agent settings). Keeps the microphone open in the background, cuts speech into utterances, labels each as the user
 * or someone else by the voiceprint, transcribes it with the speech-to-text server, and lets ListenCore keep short facts about the user from both sides
 * of a conversation. It uses its own microphone capture, so the "Hey Roxy" on-device wake service is switched off while this runs.
 */
class ListenService : Service() {
    @Volatile private var running = false
    private val pool = java.util.concurrent.Executors.newSingleThreadExecutor() // utterances are read in the order they were spoken
    private var thread: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "STOP") { running = false; getSharedPreferences("agent_brain", MODE_PRIVATE).edit().putBoolean("listen_enabled", false).apply(); stopSelf(); return START_NOT_STICKY }
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("roxy_listen", "Roxy listening to you", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 815, Intent(this, AgentSettingsActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this, 816, Intent(this, ListenService::class.java).setAction("STOP"), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(this, "roxy_listen").setSmallIcon(android.R.drawable.ic_btn_speak_now).setContentTitle("Roxy is listening to you").setContentText("Audio is not kept. Tap to open settings.")
            .setContentIntent(open).setOngoing(true).addAction(Notification.Action.Builder(null, "Stop listening", stop).build()).build()
        try { startForeground(815, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) } catch (e: RuntimeException) { stopSelf(); return START_NOT_STICKY }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { stopSelf(); return START_NOT_STICKY }
        if (!running) { running = true; thread = Thread { loop() }.also { it.isDaemon = true; it.start() } }
        return START_STICKY
    }
    override fun onDestroy() { running = false; super.onDestroy() }

    private fun loop() {
        val rate = VoicePrint.RATE; val chunk = rate / 50 // 20 ms
        val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try { AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, chunk * 8)) } catch (e: SecurityException) { return }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return }
        rec.startRecording()
        val buf = ShortArray(chunk); val utter = ArrayList<FloatArray>(); val pre = ArrayDeque<FloatArray>(); var quiet = 0; var voiced = 0; var lastIdle = 0L
        try {
            while (running && ListenCore.enabled(this)) {
                val got = rec.read(buf, 0, chunk); if (got <= 0) continue
                val f = FloatArray(got) { buf[it] / 32768f }; var e = 0.0; for (v in f) e += v * v; val level = sqrt(e / got)
                if (WakeReply.muted()) { utter.clear(); pre.clear(); voiced = 0; quiet = 0; continue }
                if (level > 0.02) {
                    if (utter.isEmpty()) utter.addAll(pre)
                    utter.add(f); quiet = 0; voiced++
                } else if (utter.isNotEmpty()) {
                    utter.add(f); quiet++
                    if (quiet > 50) { finish(utter, voiced); utter.clear(); voiced = 0; quiet = 0 } // about 1 s of silence
                } else {
                    pre.addLast(f)
                    if (pre.size > 15) pre.removeFirst()
                }
                if (utter.size > 1250) { finish(utter, voiced); utter.clear(); voiced = 0; quiet = 0 } // 25 s at most
                val now = System.currentTimeMillis(); if (now - lastIdle > 10_000) { lastIdle = now; pool.execute { try { ListenCore.idle(this) } catch (e: Exception) { } } }
            }
        } finally { rec.stop(); rec.release(); running = false; stopSelf() }
    }
    private fun finish(parts: List<FloatArray>, voiced: Int) {
        if (voiced < 60) return // under 1.2 s of speech
        val pcm = FloatArray(parts.sumOf { it.size }); var o = 0; for (p in parts) { System.arraycopy(p, 0, pcm, o, p.size); o += p.size }
        val who = ListenCore.whoIs(this, pcm); if (who == "other" && !ListenCore.both(this)) return
        val c: Context = this
        pool.execute { try { val text = ListenCore.transcribe(c, pcm); if (text.isNotBlank()) { ListenCore.add(c, who, text); WakeReply.handle(c, who, text) } } catch (e: Exception) { /* server unreachable: this utterance is dropped */ } }
    }
}

/** Records the user talking for [seconds] and stores one voiceprint from it. Blocking; call from a worker thread. Returns an error message or "". */
internal object VoiceEnroll {
    fun record(c: Context, seconds: Int, onTick: (Int) -> Unit): String {
        if (c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return "Microphone permission is needed first."
        c.stopService(Intent(c, ListenService::class.java)) // one microphone user at a time
        val rate = VoicePrint.RATE; val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try { AudioRecord(MediaRecorder.AudioSource.MIC, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, rate)) } catch (e: SecurityException) { return "Microphone permission is needed first." }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return "The microphone could not be opened." }
        val all = ShortArray(rate * seconds); var n = 0; val buf = ShortArray(rate / 10); var tick = -1
        rec.startRecording()
        try { while (n < all.size) { val got = rec.read(buf, 0, minOf(buf.size, all.size - n)); if (got <= 0) break; System.arraycopy(buf, 0, all, n, got); n += got; val left = seconds - n / rate; if (left != tick) { tick = left; onTick(left) } } } finally { rec.stop(); rec.release() }
        val seg = (rate * 2.5).toInt(); val parts = ArrayList<FloatArray>(); var s = 0
        while (s + seg <= n) { parts.add(FloatArray(seg) { all[s + it] / 32768f }); s += seg }
        val print = VoicePrint.enroll(parts) ?: return "Not enough clear speech was heard. Talk continuously for the whole time, close to the microphone, and try again."
        ListenCore.addPrint(c, print); return ""
    }
}
