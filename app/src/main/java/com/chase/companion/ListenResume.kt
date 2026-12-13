package com.chase.companion

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Keeps the "listen for her name" service going in the background. The service itself is sticky and survives the app being swiped away;
 * this brings it back after a reboot or an app update when listening is switched on.
 * Android 14+ does not let a microphone service start straight from boot, so when that is refused a tap-to-resume notification is posted instead.
 */
class ListenResumeReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent?) {
        val a = i?.action ?: return
        if (a != Intent.ACTION_BOOT_COMPLETED && a != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try { Gossip.schedule(c) } catch (e: Exception) { }
        val listenToMe = c.getSharedPreferences("agent_brain", Context.MODE_PRIVATE).getBoolean("listen_enabled", false)
        if (!listenToMe && !c.getSharedPreferences("hands_free_options", Context.MODE_PRIVATE).getBoolean("listening_enabled", false)) return
        try { c.startForegroundService(Intent(c, if (listenToMe) ListenService::class.java else HandsFreeService::class.java)) }
        catch (e: RuntimeException) {
            val nm = c.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(NotificationChannel("roxy_resume", "Resume listening", NotificationManager.IMPORTANCE_DEFAULT))
            val open = PendingIntent.getActivity(c, 814, Intent(c, AgentSettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            nm.notify(814, android.app.Notification.Builder(c, "roxy_resume").setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("Roxy stopped listening").setContentText("Tap to start listening for her name again.").setContentIntent(open).setAutoCancel(true).build())
        }
    }
}
