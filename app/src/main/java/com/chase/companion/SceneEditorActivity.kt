package com.chase.companion

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.Bundle
import android.view.MotionEvent
import android.view.View
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject

/** 2D scene editor: pick a backdrop, add shapes and drag them where you want. Saves per character, same format as the desktop app. */
class SceneEditorActivity : Activity() {
    private lateinit var scene: JSONObject
    private var sel: String? = null
    private lateinit var name: String
    private lateinit var flat: Flat
    private lateinit var list: Spinner
    private val d by lazy { resources.displayMetrics.density }
    private fun props(): JSONArray = scene.getJSONArray("props")
    private fun prop(id: String?): JSONObject? { for (i in 0 until props().length()) if (props().getJSONObject(i).getString("id") == id) return props().getJSONObject(i); return null }
    private fun save() { SceneStore.save(this, name, scene); scene = SceneStore.load(this, name) }

    private inner class Flat(c: Context) : View(c) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG); private var drag: JSONObject? = null
        private fun u(p: JSONObject) = ((p.getDouble("x") + 3) / 6).toFloat() * width
        private fun v(p: JSONObject) = (0.85 - p.getDouble("y") * 0.22).toFloat() * height
        private fun size(p: JSONObject) = (0.16 * p.getDouble("s") * (1 + p.getDouble("z") * 0.12)).toFloat() * height
        override fun onMeasure(w: Int, h: Int) { val ww = MeasureSpec.getSize(w); setMeasuredDimension(ww, ww * 9 / 16) }
        override fun onDraw(cv: Canvas) {
            SceneStore.backdrop(context, name)?.let { it.setBounds(0, 0, width, height); it.draw(cv) } ?: cv.drawColor(Color.parseColor(scene.getJSONObject("bg").getString("c1")))
            if (scene.getJSONObject("floor").getBoolean("on")) { paint.color = Color.parseColor(scene.getJSONObject("floor").getString("color")); cv.drawRect(0f, height * 0.85f, width.toFloat(), height.toFloat(), paint) }
            paint.style = Paint.Style.STROKE; paint.color = 0x88ffffff.toInt(); paint.strokeWidth = d; cv.drawRoundRect(RectF(width * 0.41f, height * 0.23f, width * 0.59f, height * 0.85f), 40f, 40f, paint); paint.style = Paint.Style.FILL
            for (i in 0 until props().length()) {
                val p = props().getJSONObject(i); val s = size(p); val x = u(p); val y = v(p); paint.color = Color.parseColor(p.getString("color"))
                val r = RectF(x - s / 2, y - s, x + s / 2, y)
                when (p.getString("kind")) { "sphere" -> cv.drawOval(r, paint); "cone" -> { val t = android.graphics.Path().apply { moveTo(x, r.top); lineTo(r.left, r.bottom); lineTo(r.right, r.bottom); close() }; cv.drawPath(t, paint) }
                    "cylinder" -> cv.drawRoundRect(r, s / 3, s / 8, paint); "panel" -> cv.drawRect(RectF(x - s / 2, y - s * 0.75f, x + s / 2, y), paint); else -> cv.drawRect(r, paint) }
                if (p.getString("id") == sel) { val o = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; color = 0xff66ccff.toInt(); strokeWidth = 2 * d }; cv.drawRect(r, o) }
            }
        }
        override fun onTouchEvent(e: MotionEvent): Boolean {
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { parent.requestDisallowInterceptTouchEvent(true); drag = null
                    for (i in props().length() - 1 downTo 0) { val p = props().getJSONObject(i); val s = size(p); if (Math.abs(e.x - u(p)) <= s / 2 + 12 * d && e.y <= v(p) + 12 * d && e.y >= v(p) - s - 12 * d) { drag = p; break } }
                    sel = drag?.getString("id"); syncUi(); invalidate() }
                MotionEvent.ACTION_MOVE -> drag?.let { p ->
                    p.put("x", ((e.x / width) * 2 - 1).toDouble() * 3); p.put("y", ((0.85 - e.y / height) / 0.22).toDouble().coerceIn(0.0, 3.0)); p.put("x", p.getDouble("x").coerceIn(-3.0, 3.0)); invalidate() }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (drag != null) { drag = null; save(); invalidate() }
            }
            return true
        }
    }

    private fun syncUi() {
        val ids = (0 until props().length()).map { props().getJSONObject(it).let { p -> "${p.getString("kind")} ${p.getString("id")}" } }
        list.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, ids.ifEmpty { listOf("(no shapes yet)") })
        val i = (0 until props().length()).firstOrNull { props().getJSONObject(it).getString("id") == sel }; if (i != null) list.setSelection(i)
    }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b); name = intent.getStringExtra("name") ?: CompanionCue.name; scene = SceneStore.load(this, name)
        val p = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((12 * d).toInt(), (12 * d).toInt(), (12 * d).toInt(), (12 * d).toInt()) }
        fun row() = LinearLayout(this).also { p.addView(it) }
        fun btn(t: String, a: () -> Unit) = Button(this).apply { text = t; isAllCaps = false; setOnClickListener { a() } }
        p.addView(TextView(this).apply { text = "Scene for $name"; textSize = 20f })
        flat = Flat(this); p.addView(flat, LinearLayout.LayoutParams(-1, -2))
        p.addView(TextView(this).apply { text = "Drag a shape to move it. The dashed outline is where the character stands. Saved automatically."; textSize = 12f })
        val bg = row()
        val kinds = listOf("color", "gradient", "image")
        bg.addView(btn("Backdrop: ${scene.getJSONObject("bg").getString("kind")}") { val k = kinds[(kinds.indexOf(scene.getJSONObject("bg").getString("kind")) + 1) % 3]; if (k == "image" && scene.getJSONObject("bg").isNull("image")) pickImage() else { scene.getJSONObject("bg").put("kind", k); save(); recreate() } })
        bg.addView(btn("Picture…") { pickImage() })
        val palette = listOf("#1b2a41", "#324a5f", "#2d1b3d", "#5b2333", "#1f4d3a", "#e8d9b5", "#f2f2f2", "#000000")
        fun swatches(label: String, key: String) { val r = row(); r.addView(TextView(this).apply { text = label }); val sc = HorizontalScrollView(this); val inner = LinearLayout(this); sc.addView(inner); r.addView(sc)
            for (c in palette) inner.addView(View(this).apply { setBackgroundColor(Color.parseColor(c)); setOnClickListener { scene.getJSONObject("bg").put(key, c); if (scene.getJSONObject("bg").getString("kind") == "image") scene.getJSONObject("bg").put("kind", "gradient"); save(); flat.invalidate() } }, LinearLayout.LayoutParams((40 * d).toInt(), (32 * d).toInt()).apply { setMargins(4, 0, 4, 0) }) }
        swatches("Color 1 ", "c1"); swatches("Color 2 ", "c2")
        row().apply { addView(Switch(this@SceneEditorActivity).apply { text = "Floor"; isChecked = scene.getJSONObject("floor").getBoolean("on"); setOnCheckedChangeListener { _, on -> scene.getJSONObject("floor").put("on", on); save(); flat.invalidate() } }) }
        val add = row(); val kindSp = Spinner(this).apply { adapter = ArrayAdapter(this@SceneEditorActivity, android.R.layout.simple_spinner_dropdown_item, SceneStore.kinds) }
        add.addView(kindSp, LinearLayout.LayoutParams(0, -2, 1f))
        add.addView(btn("Add shape") { var n = 1; while (prop("p$n") != null) n++; props().put(JSONObject().put("id", "p$n").put("kind", kindSp.selectedItem as String).put("color", "#c0392b").put("x", 0).put("y", 0).put("z", 0).put("s", 1).put("r", 0)); save(); sel = "p$n"; syncUi(); flat.invalidate() })
        list = Spinner(this); p.addView(list)
        list.onItemSelectedListener = object : AdapterView.OnItemSelectedListener { override fun onNothingSelected(a: AdapterView<*>?) {}
            override fun onItemSelected(a: AdapterView<*>?, v: View?, i: Int, id: Long) { if (i < props().length()) { sel = props().getJSONObject(i).getString("id"); flat.invalidate() } } }
        val tune = row()
        tune.addView(TextView(this).apply { text = "Size " }); tune.addView(SeekBar(this).apply { max = 29; progress = 9
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener { override fun onStartTrackingTouch(s: SeekBar?) {} override fun onStopTrackingTouch(s: SeekBar?) { save() }
                override fun onProgressChanged(s: SeekBar?, v: Int, u: Boolean) { if (u) prop(sel)?.put("s", 0.1 + v / 10.0).also { flat.invalidate() } } }) }, LinearLayout.LayoutParams(0, -2, 1f))
        val colors = row(); val sc = HorizontalScrollView(this); val inner = LinearLayout(this); sc.addView(inner); colors.addView(sc)
        for (c in listOf("#c0392b", "#e67e22", "#f1c40f", "#27ae60", "#2980b9", "#8e44ad", "#ecf0f1", "#2c3e50")) inner.addView(View(this).apply { setBackgroundColor(Color.parseColor(c)); setOnClickListener { prop(sel)?.put("color", c); save(); flat.invalidate() } }, LinearLayout.LayoutParams((40 * d).toInt(), (32 * d).toInt()).apply { setMargins(4, 0, 4, 0) })
        val x = row()
        x.addView(btn("Delete shape") { val a = JSONArray(); for (i in 0 until props().length()) if (props().getJSONObject(i).getString("id") != sel) a.put(props().getJSONObject(i)); scene.put("props", a); sel = null; save(); syncUi(); flat.invalidate() })
        x.addView(btn("Export") { startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, "scene-${name.lowercase().replace(Regex("[^a-z0-9]+"), "-")}.json"), 2) })
        x.addView(btn("Import") { startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 3) })
        setContentView(ScrollView(this).apply { addView(p) }); syncUi()
    }
    private fun pickImage() = startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), 1)
    @Deprecated("fine for a small editor") override fun onActivityResult(req: Int, res: Int, data: Intent?) {
        super.onActivityResult(req, res, data); val uri = data?.data ?: return; if (res != RESULT_OK) return
        try {
            when (req) {
                1 -> SceneStore.imageData(this, uri)?.let { scene.getJSONObject("bg").put("image", it).put("kind", "image"); save(); recreate() }
                2 -> contentResolver.openOutputStream(uri)?.use { it.write(scene.toString().toByteArray()) }
                3 -> { scene = SceneStore.clean(JSONObject(contentResolver.openInputStream(uri)!!.use { String(it.readBytes()) })); save(); recreate() }
            }
        } catch (e: Exception) { Toast.makeText(this, "That did not work: ${e.message}", Toast.LENGTH_LONG).show() }
    }
}
