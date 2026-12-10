package com.chase.companion

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.quicksettings.TileService
import android.service.voice.VoiceInteractionService
import android.service.voice.VoiceInteractionSession
import android.service.voice.VoiceInteractionSessionService
import android.speech.RecognitionService
import android.speech.SpeechRecognizer

/** Lets Android offer Roxy as the default digital assistant (power-button / corner-swipe / "assistant" gesture). */
class RoxyInteractionService : VoiceInteractionService()

class RoxySessionService : VoiceInteractionSessionService() {
    override fun onNewSession(args: Bundle?): VoiceInteractionSession = RoxySession(this)
}

class RoxySession(private val ctx: android.content.Context) : VoiceInteractionSession(ctx) {
    override fun onShow(args: Bundle?, showFlags: Int) {
        super.onShow(args, showFlags)
        try { startAssistantActivity(Intent(ctx, SummonActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (e: RuntimeException) { }
        hide()
    }
}

/** Android requires an assistant to name a recognition service. Roxy never uses it for recognition (that is done by the on-device recognizer in the app), so it only reports an error. */
class RoxyRecognitionService : RecognitionService() {
    override fun onStartListening(recognizerIntent: Intent?, listener: Callback?) { try { listener?.error(SpeechRecognizer.ERROR_CLIENT) } catch (e: Exception) { } }
    override fun onCancel(listener: Callback?) {}
    override fun onStopListening(listener: Callback?) {}
}

/** Quick Settings tile: tap to summon Roxy. */
class RoxyTile : TileService() {
    override fun onClick() {
        val i = Intent(this, SummonActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE))
        else @Suppress("DEPRECATION") startActivityAndCollapse(i)
    }
}
