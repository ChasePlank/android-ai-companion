package com.chase.companion

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.TextView

/** The "she is working on a reply" bubble: animated dots so the app never looks frozen. It stops by itself when it leaves the screen. */
internal object ThinkingBubble {
    fun create(c: Context, who: String, ink: Int, card: Int): TextView {
        val h = Handler(Looper.getMainLooper()); var n = 0; var on = true
        val t = TextView(c).apply {
            setTextColor(ink); textSize = 16f; setPadding(36, 24, 36, 24); text = "$who is thinking"
            background = GradientDrawable().apply { setColor(card); cornerRadius = 36f }
            contentDescription = "$who is working on a reply"
        }
        val tick = object : Runnable { override fun run() { if (!on) return; n = (n + 1) % 4; t.text = "$who is thinking" + ".".repeat(n); h.postDelayed(this, 450) } }
        t.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) { on = true; h.removeCallbacks(tick); h.postDelayed(tick, 450) }
            override fun onViewDetachedFromWindow(v: View) { on = false; h.removeCallbacks(tick) }
        })
        return t
    }
}
