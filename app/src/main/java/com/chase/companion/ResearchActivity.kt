package com.chase.companion

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Research a character from the web, then review every fact (with its sources and exact quotes) before anything is applied. See Research.kt. */
class ResearchActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var list: LinearLayout
    private val ui = Handler(Looper.getMainLooper())
    private val checks = LinkedHashMap<String, CheckBox>()
    private var char = "Roxanne"
    private var baseMood = "even"
    private val bases = listOf("even", "happy", "playful", "affectionate", "content", "calm", "curious", "smug", "tired", "bored", "lonely", "sad", "anxious", "annoyed", "angry")

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        char = intent.getStringExtra("char") ?: "Roxanne"
        val d = resources.displayMetrics.density; val pad = (16 * d).toInt()
        val p = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }
        setContentView(ScrollView(this).apply { addView(p) })
        fun text(t: String, size: Float = 14f) = TextView(this).apply { text = t; textSize = size; setPadding(0, (6 * d).toInt(), 0, (6 * d).toInt()) }
        fun field(hint: String, lines: Int = 1) = EditText(this).apply { this.hint = hint; if (lines > 1) { minLines = lines; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE } else inputType = InputType.TYPE_CLASS_TEXT }
        fun button(t: String, a: () -> Unit) = Button(this).apply { text = t; setOnClickListener { a() } }
        p.addView(text("Research $char from the web", 20f))
        p.addView(text("Searches several sites, keeps only facts whose exact quote is on the page, and marks a fact verified only when two independent sites agree. Fan-made sites are skipped. You review every fact and its source before anything is applied."))
        val hint = field("Show / game / series (only if she is not a built-in character)"); if (Research.known[char] == null) p.addView(hint)
        p.addView(text("Fan-made version (optional): describe it, give a link, or say where to find that specific version.", 13f))
        val fanLabel = field("Name of the version"); val fanDesc = field("Describe it", 4); val fanLink = field("Link (https://)"); val fanWhere = field("Or where to find it")
        listOf(fanLabel, fanDesc, fanLink, fanWhere).forEach { p.addView(it) }
        p.addView(button("Research from the web") {
            val fan = if (listOf(fanLabel, fanDesc, fanLink, fanWhere).any { it.text.isNotBlank() }) Research.Fan(fanLabel.text.toString(), fanDesc.text.toString(), fanLink.text.toString(), fanWhere.text.toString()) else null
            val r = Research.start(this, char, hint.text.toString(), fan)
            status.text = if (r.started) "Researching…" else r.message; if (r.started) poll()
        })
        status = text(""); p.addView(status)
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }; p.addView(list)
        render(); poll()
    }

    private fun poll() {
        val j = Research.job
        status.text = when { j == null -> status.text; j.error.isNotEmpty() -> "Research failed: ${j.error}"; j.done -> "Research ready: check each fact, then apply."; else -> "Researching… ${j.step}" }
        if (j != null && !j.done) ui.postDelayed({ poll() }, 1500) else render()
    }

    private fun render() {
        list.removeAllViews(); checks.clear()
        val d = resources.displayMetrics.density
        val r = Research.report(this, char) ?: return
        val items = r.optJSONArray("items") ?: return
        val applied = r.optBoolean("applied"); val appliedIds = r.optJSONArray("appliedIds")?.let { a -> (0 until a.length()).map { a.getString(it) }.toSet() } ?: emptySet()
        val variant = r.optString("variant", "canon")
        list.addView(TextView(this).apply { textSize = 14f; text = "$char: ${if (variant == "canon") "canon (${r.optString("franchise").ifEmpty { "player description" }})" else "fan-made version: " + variant.removePrefix("fan:")}${if (applied) " — applied" else ""}. ${items.length()} facts found, ${r.optJSONArray("skipped")?.length() ?: 0} sources skipped." })
        for (cat in Research.categories) {
            val inCat = (0 until items.length()).map { items.getJSONObject(it) }.filter { it.optString("category") == cat }; if (inCat.isEmpty()) continue
            list.addView(TextView(this).apply { text = cat.replaceFirstChar { it.uppercase() }; textSize = 16f; setPadding(0, (12 * d).toInt(), 0, (2 * d).toInt()) })
            for (i in inCat) {
                val status = when (i.optString("status")) { "verified" -> "verified by 2+ sites"; "single" -> "single source"; "player" -> "from you"; else -> i.optString("status") }
                val cb = CheckBox(this).apply { text = "${i.optString("claim")} [$status]"; isChecked = if (applied) i.optString("id") in appliedIds else i.optString("status") != "single" }
                checks[i.optString("id")] = cb; list.addView(cb)
                val src = i.optJSONArray("sources"); val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = android.view.View.GONE; setPadding((32 * d).toInt(), 0, 0, 0) }
                for (k in 0 until (src?.length() ?: 0)) {
                    val s = src!!.getJSONObject(k); val url = s.optString("url")
                    box.addView(TextView(this).apply { textSize = 12f; text = "\u201c${s.optString("quote")}\u201d\n${s.optString("domain")}" + if (url.startsWith("http")) "  (tap to open)" else ""
                        if (url.startsWith("http")) setOnClickListener { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } })
                }
                list.addView(Button(this).apply { text = "Show ${src?.length() ?: 0} source(s)"; textSize = 11f; setOnClickListener { box.visibility = if (box.visibility == android.view.View.GONE) android.view.View.VISIBLE else android.view.View.GONE } })
                list.addView(box)
            }
        }
        list.addView(Button(this).apply { text = "Baseline mood: $baseMood (tap to change)"; setOnClickListener { baseMood = bases[(bases.indexOf(baseMood) + 1) % bases.size]; text = "Baseline mood: $baseMood (tap to change)" } })
        list.addView(Button(this).apply { text = "Apply the facts I kept"; setOnClickListener {
            val ids = checks.filter { it.value.isChecked }.keys
            try { val n = Research.apply(this@ResearchActivity, char, ids, baseMood, 1.0); status.text = "Applied $n facts."; Mood.reset(this@ResearchActivity, char); render() } catch (e: IllegalArgumentException) { status.text = e.message ?: "Nothing applied" } } })
        list.addView(Button(this).apply { text = "Discard this research"; setOnClickListener { Research.discard(this@ResearchActivity, char); render() } })
    }
}
