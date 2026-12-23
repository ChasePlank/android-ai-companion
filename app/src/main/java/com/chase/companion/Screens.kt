package com.chase.companion

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The simple screens: Home (the character plus a slim Chat / Talk / Menu bar), Menu, and Tools (the rig and animation testing
 * pages that used to crowd the home screen). Built after the page renders, so the older page code underneath is untouched.
 */
internal object Screens {
    private const val BUILT = "screens-built"

    fun build(panel: LinearLayout, nav: ChatLayout.Nav) {
        val page = nav.page()
        if (page != "Full Rig Inspection" && page != "Menu" && page != "Tools") return
        if (!nav.hasCharacter()) return
        if (panel.childCount > 0 && panel.getChildAt(0).tag == BUILT) return
        panel.removeAllViews()
        val c = nav.colors(); val card = c[0]; val ink = c[1]; val accent = c[2]
        val d = panel.resources.displayMetrics.density
        fun dp(v: Int) = (v * d).toInt()
        fun shape(fill: Int, stroke: Boolean) = GradientDrawable().apply { setColor(fill); cornerRadius = dp(16).toFloat(); if (stroke) setStroke(dp(1), accent) }
        val marker = android.view.View(panel.context).apply { tag = BUILT }; panel.addView(marker, LinearLayout.LayoutParams(0, 0))
        when (page) {
            "Full Rig Inspection" -> {
                nav.title(nav.name().removePrefix("naked "))
                val row = LinearLayout(panel.context).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER }
                fun pill(text: String, primary: Boolean, action: () -> Unit) {
                    val b = Button(panel.context).apply {
                        this.text = text; isAllCaps = false; textSize = 16f; minHeight = dp(48); minimumHeight = dp(48)
                        setTextColor(if (primary) Color.WHITE else ink); background = shape(if (primary) accent else card, !primary)
                        setOnClickListener { try { action() } catch (e: Exception) { } }
                    }
                    row.addView(b, LinearLayout.LayoutParams(0, -2, 1f).apply { setMargins(dp(6), dp(6), dp(6), dp(6)) })
                }
                pill("Chat", true) { nav.go("Chat") }
                pill("Talk", false) { nav.open(SummonActivity::class.java) }
                pill("Menu", false) { nav.go("Menu") }
                panel.addView(row, LinearLayout.LayoutParams(-1, -2))
            }
            "Menu" -> {
                nav.title("Menu")
                row(panel, nav, "Switch character", "Choose who you are talking to", card, ink, accent) { nav.switchCharacter() }
                row(panel, nav, "Settings", "Theme, voice and volume for ${nav.name().removePrefix("naked ")}", card, ink, accent) { nav.go("Settings") }
                row(panel, nav, "Assistant settings", "Chat model, sync, memory, personality, research", card, ink, accent) { nav.open(AgentSettingsActivity::class.java) }
                row(panel, nav, "Scene editor", "Backdrop and props", card, ink, accent) { nav.open(SceneEditorActivity::class.java) }
                row(panel, nav, "Tools", "Rig, animation and voice testing", card, ink, accent) { nav.go("Tools") }
            }
            else -> {
                nav.title("Tools")
                for ((t, sub) in listOf("Node Control" to "Move individual rig nodes", "Animations" to "Play embedded animation clips", "Toggles" to "Feature switches", "Voice Test" to "Check speech and mouth movement", "Defaults" to "Orientation and saved rest poses")) row(panel, nav, t, sub, card, ink, accent) { nav.go(t) }
                row(panel, nav, "Previous model inspector", "The older inspection screen", card, ink, accent) { nav.open(ModelNodeActivity::class.java) }
                row(panel, nav, "Hands-free assistant", "Local listening test", card, ink, accent) { nav.open(HandsFreeActivity::class.java) }
            }
        }
    }

    private fun row(panel: LinearLayout, nav: ChatLayout.Nav, title: String, subtitle: String, card: Int, ink: Int, accent: Int, action: () -> Unit) {
        val d = panel.resources.displayMetrics.density
        fun dp(v: Int) = (v * d).toInt()
        val box = LinearLayout(panel.context).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(18), dp(12), dp(18), dp(12))
            background = GradientDrawable().apply { setColor(card); cornerRadius = dp(16).toFloat() }
            isClickable = true; setOnClickListener { try { action() } catch (e: Exception) { } }
        }
        box.addView(TextView(panel.context).apply { text = title; textSize = 17f; setTextColor(ink) })
        box.addView(TextView(panel.context).apply { text = subtitle; textSize = 12f; setTextColor(ink); alpha = 0.7f })
        panel.addView(box, LinearLayout.LayoutParams(-1, -2).apply { setMargins(dp(6), dp(5), dp(6), dp(5)) })
    }
}
