package com.chase.companion

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.provider.OpenableColumns
import android.view.SurfaceView
import android.widget.FrameLayout
import android.widget.ImageView
import com.google.android.filament.android.UiHelper
import java.io.File
import java.lang.ref.WeakReference

/**
 * 2D backgrounds behind the character: theme colour, built-in colours and gradients, and images you import.
 * The 3D view is drawn with a transparent clear colour on top of an ImageView, so anything behind it shows through.
 * Roxanne can switch it with [BACKGROUND: name] (see BodyControl.process). The desktop app also has 3D scenes; this phone version is 2D only.
 */
internal object PhoneBackground {
    const val REQUEST = 7311
    private const val PREFS = "alongside_background"
    private class Preset(val id: String, val label: String, val top: Int, val bottom: Int)
    private val presets = listOf(
        Preset("default", "Theme default", 0, 0),
        Preset("night", "Night sky", Color.rgb(11, 16, 38), Color.rgb(39, 64, 127)),
        Preset("sunset", "Sunset", Color.rgb(255, 154, 90), Color.rgb(107, 63, 160)),
        Preset("meadow", "Meadow", Color.rgb(207, 232, 196), Color.rgb(79, 143, 90)),
        Preset("studio", "Studio grey", Color.rgb(43, 47, 54), Color.rgb(43, 47, 54)),
        Preset("white", "White", Color.rgb(244, 244, 244), Color.rgb(244, 244, 244)),
        Preset("black", "Black", Color.BLACK, Color.BLACK)
    )
    private var back: WeakReference<ImageView>? = null
    private var theme = Color.BLACK
    private var appContext: Context? = null

    fun attach(c: Context) { appContext = c.applicationContext }
    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun dir(c: Context) = File(c.filesDir, "backgrounds").apply { mkdirs() }
    private fun key(s: String) = s.lowercase().substringBeforeLast('.').replace(Regex("[^a-z0-9]"), "")
    private fun imported(c: Context): List<File> = dir(c).listFiles { f -> f.isFile }?.sortedBy { it.name }.orEmpty()
    fun current(c: Context): String = prefs(c).getString("active", "default") ?: "default"
    fun label(c: Context): String { val id = current(c); return presets.firstOrNull { it.id == id }?.label ?: id }
    fun names(c: Context): List<String> = presets.map { it.id } + imported(c).map { it.nameWithoutExtension }

    /** UiHelper that keeps the surface translucent so the background shows behind the model. */
    fun helper(): UiHelper = UiHelper(UiHelper.ContextErrorPolicy.DONT_CHECK).apply { setOpaque(false); setMediaOverlay(false) }

    /** Wraps [surface] in a frame with the background image view underneath it. */
    fun container(a: Activity, surface: SurfaceView, themeColor: Int): FrameLayout {
        appContext = a.applicationContext; theme = themeColor
        val image = ImageView(a).apply { scaleType = ImageView.ScaleType.CENTER_CROP }
        back = WeakReference(image)
        surface.setZOrderOnTop(true); surface.holder.setFormat(PixelFormat.TRANSLUCENT)
        val frame = FrameLayout(a)
        frame.addView(image, FrameLayout.LayoutParams(-1, -1)); frame.addView(surface, FrameLayout.LayoutParams(-1, -1))
        paint(a)
        return frame
    }

    private fun paint(c: Context) {
        val view = back?.get() ?: return
        val id = current(c); val preset = presets.firstOrNull { it.id == id }
        view.setImageDrawable(null); view.setBackgroundColor(theme)
        if (preset != null) {
            if (preset.id != "default") view.setImageDrawable(GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(preset.top, preset.bottom)))
            return
        }
        val file = imported(c).firstOrNull { it.nameWithoutExtension == id } ?: return
        try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }; BitmapFactory.decodeFile(file.path, bounds)
            var sample = 1; while (bounds.outWidth / sample > 2048 || bounds.outHeight / sample > 2048) sample *= 2
            BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })?.let { view.setImageBitmap(it) }
        } catch (e: Exception) { /* keep the colour */ }
    }

    /** Switches to the background called [name] (an id, label or imported file name). Returns false if there is no such background. */
    fun select(c: Context, name: String): Boolean {
        val k = key(name); if (k.isEmpty()) return false
        val id = presets.firstOrNull { key(it.id) == k || key(it.label) == k }?.id ?: imported(c).firstOrNull { key(it.name) == k }?.nameWithoutExtension ?: return false
        prefs(c).edit().putString("active", id).apply(); paint(c); return true
    }

    /** Called when she writes [BACKGROUND: name]. Safe from any thread. */
    fun fromAgent(name: String) {
        val c = appContext ?: return
        if (select(c, name)) back?.get()?.post { paint(c) }
    }

    /** The picker shown from Settings. [changed] runs after a new choice. */
    fun choose(a: Activity, changed: () -> Unit) {
        val all = names(a); val labels = all.map { id -> presets.firstOrNull { it.id == id }?.label ?: id } + "Import an image…"
        AlertDialog.Builder(a).setTitle("Background").setItems(labels.toTypedArray()) { _, i ->
            if (i < all.size) { prefs(a).edit().putString("active", all[i]).apply(); paint(a); changed() }
            else a.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = "image/*" }, REQUEST)
        }.setNegativeButton("Cancel", null).show()
    }

    /** Copies a picked image into the app and switches to it. Returns true when the result belonged to this screen. */
    fun handle(a: Activity, requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != REQUEST) return false
        val uri: Uri = data?.data ?: return true
        if (resultCode != Activity.RESULT_OK) return true
        try {
            var name = "background_${System.currentTimeMillis()}.img"
            a.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) name = it.getString(0) ?: name }
            name = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(60)
            val out = File(dir(a), name)
            a.contentResolver.openInputStream(uri)?.use { input -> out.outputStream().use { o -> val buf = ByteArray(65536); var total = 0L; while (true) { val n = input.read(buf); if (n < 0) break; total += n; if (total > 25L * 1024 * 1024) { out.delete(); return true }; o.write(buf, 0, n) } } }
            if (BitmapFactory.decodeFile(out.path, BitmapFactory.Options().apply { inJustDecodeBounds = true }).let { true } && out.length() > 0) { prefs(a).edit().putString("active", out.nameWithoutExtension).apply(); paint(a) }
        } catch (e: Exception) { /* ignore a bad file */ }
        return true
    }
}
