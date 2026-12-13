package com.chase.companion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.speech.tts.TextToSpeech
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * "Listen to me" also answers when it hears her name at the start of what you said ("Roxy, what's the weather like?"). One microphone user does both jobs,
 * so the on-device "Hey Roxy" service does not have to run. Only your own voice (or any voice, if none is enrolled) wakes her; other people's never do.
 * The reply is spoken in Roxy's voice when the desktop link is on, otherwise with the phone voice, and the microphone is ignored while she talks.
 */
internal object WakeReply {
    private val wake = Regex("^\\W*(?:hey\\s+|hi\\s+|ok\\s+)?(roxy|roxanne|roxie)\\b[\\s\\p{Punct}]*(.*)$", RegexOption.IGNORE_CASE)
    @Volatile var mutedUntil = 0L
    fun enabled(c: Context) = AgentBrain.prefs(c).getBoolean("listen_wake", true)
    fun muted() = System.currentTimeMillis() < mutedUntil

    /** The question after her name, or null if she was not addressed. */
    fun addressed(text: String): String? { val m = wake.find(text.trim()) ?: return null; return m.groupValues[2].trim().ifEmpty { "I'm here." }.let { if (m.groupValues[2].isBlank()) "Hello Roxy" else it } }

    fun handle(c: Context, who: String, text: String) {
        if (!enabled(c) || who == "other") return
        val q = addressed(text) ?: return
        mutedUntil = System.currentTimeMillis() + 120_000 // do not hear her own voice
        try {
            val answer = AgentBrain.reply(c, q).trim()
            if (answer.isEmpty()) return
            note(c, q, answer); speak(c, answer)
        } catch (e: Exception) { note(c, q, "I could not answer: " + (e.message ?: "the model is not reachable")) }
        finally { mutedUntil = System.currentTimeMillis() + 1500 }
    }

    private fun note(c: Context, q: String, a: String) {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("roxy_reply", "Roxy replies", NotificationManager.IMPORTANCE_DEFAULT))
        nm.notify(817, Notification.Builder(c, "roxy_reply").setSmallIcon(android.R.drawable.ic_btn_speak_now).setContentTitle("Roxy").setContentText(a.take(200)).setStyle(Notification.BigTextStyle().bigText(a.take(1000))).setSubText(q.take(60)).setAutoCancel(true).build())
    }

    private fun speak(c: Context, text: String) {
        val id = SpeechJawState.prepare(); val done = CountDownLatch(1)
        if (RoxyVoice.wanted(c)) {
            var failed = false
            RoxyVoice.speak(c, text, onStart = { SpeechJawState.started(id) }, onFail = { failed = true; done.countDown() }, onDone = { SpeechJawState.finished(id); done.countDown() })
            done.await(130, TimeUnit.SECONDS); if (!failed) return
        }
        val ready = CountDownLatch(1); var ok = false; var tts: TextToSpeech? = null
        tts = TextToSpeech(c.applicationContext) { s -> ok = s == TextToSpeech.SUCCESS; ready.countDown() }
        ready.await(5, TimeUnit.SECONDS)
        if (!ok) { SpeechJawState.finished(id); tts.shutdown(); return }
        val fin = CountDownLatch(1)
        tts.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
            override fun onStart(u: String?) { SpeechJawState.started(id) }
            override fun onDone(u: String?) { fin.countDown() }
            @Deprecated("old callback") override fun onError(u: String?) { fin.countDown() }
        })
        if (tts.speak(text.take(3500), TextToSpeech.QUEUE_FLUSH, null, id) == TextToSpeech.SUCCESS) fin.await(120, TimeUnit.SECONDS)
        SpeechJawState.finished(id); tts.shutdown()
    }
}
