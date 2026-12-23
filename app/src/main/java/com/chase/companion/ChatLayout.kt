package com.chase.companion

import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CompoundButton
import android.widget.LinearLayout
import android.widget.ScrollView

/**
 * Makes the Chat page about the conversation: the 3D view shrinks to a strip, the message list gets most of the screen,
 * and the Send / Stop / Clear buttons become one compact row. Other pages are left exactly as they were.
 */
internal object ChatLayout {
    /** What the screen builder needs from the activity. */
    class Nav(
        val page: () -> String, val hasCharacter: () -> Boolean, val name: () -> String,
        val colors: () -> IntArray,            // card, ink, accent
        val go: (String) -> Unit, val switchCharacter: () -> Unit, val open: (Class<*>) -> Unit, val title: (String) -> Unit,
    )
    fun install(panel: LinearLayout, scroll: ScrollView, nav: Nav) {
        var pending = false
        fun refresh() {
            pending = false
            try { Screens.build(panel, nav); apply(panel, scroll, nav.page()) } catch (e: Exception) { }
        }
        panel.setOnHierarchyChangeListener(object : ViewGroup.OnHierarchyChangeListener {
            override fun onChildViewAdded(parent: View?, child: View?) { if (!pending) { pending = true; panel.post { refresh() } } }
            override fun onChildViewRemoved(parent: View?, child: View?) { }
        })
    }

    private fun apply(panel: LinearLayout, scroll: ScrollView, page: String) {
        val chat = page == "Chat"
        val root = scroll.parent as? LinearLayout ?: return
        val surface = (0 until root.childCount).map { root.getChildAt(it) }.firstOrNull { it is android.view.SurfaceView }
        val sl = scroll.layoutParams as? LinearLayout.LayoutParams
        if (surface != null && sl != null) {
            val ql = surface.layoutParams as LinearLayout.LayoutParams
            val (sw, cw) = when (page) { "Chat" -> 0.5f to 4f; "Full Rig Inspection" -> 3f to 0.45f; "Menu", "Tools" -> 0.4f to 3f; else -> 1f to 1.2f }
            if (ql.weight != sw || sl.weight != cw) { ql.weight = sw; sl.weight = cw; surface.layoutParams = ql; scroll.layoutParams = sl }
        }
        if (!chat) return
        val d = panel.resources.displayMetrics.density
        fun dp(v: Int) = (v * d).toInt()
        fun small(b: Button) { b.textSize = 13f; b.minHeight = dp(36); b.minimumHeight = dp(36); b.setPadding(dp(6), dp(2), dp(6), dp(2)) }
        val names = listOf("Send", "Waiting", "Stop", "Clear")
        val bar = (0 until panel.childCount).map { panel.getChildAt(it) }.filter { it is Button && it !is CompoundButton && names.any { n -> it.text.toString().startsWith(n) } }.map { it as Button }
        if (bar.isEmpty() || bar.any { it.parent !== panel }) return
        val at = panel.indexOfChild(bar.first())
        val row = LinearLayout(panel.context).apply { orientation = LinearLayout.HORIZONTAL; isBaselineAligned = false }
        bar.forEach { b ->
            panel.removeView(b); small(b)
            if (b.text.toString().startsWith("Clear")) b.text = "Clear chat"
            row.addView(b, LinearLayout.LayoutParams(0, -2, if (b.text.toString().startsWith("Send") || b.text.toString().startsWith("Waiting")) 1.3f else 1f).apply { setMargins(dp(3), dp(2), dp(3), dp(2)) })
        }
        panel.addView(row, at.coerceAtMost(panel.childCount), LinearLayout.LayoutParams(-1, -2))
    }
}
