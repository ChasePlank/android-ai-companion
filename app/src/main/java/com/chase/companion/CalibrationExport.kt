package com.chase.companion

import android.content.ContentValues
import android.content.Context
import android.os.Environment
import android.provider.MediaStore
import org.json.JSONObject

/** Writes every saved node calibration (defaults, per-axis limits, orientation) to Downloads so the desktop app can import it. */
internal object CalibrationExport {
    fun save(c: Context): String {
        val all = c.getSharedPreferences("model_node_calibration_v1", Context.MODE_PRIVATE).all
        val out = JSONObject(); for ((k, v) in all) if (v is String) out.put(k, v)
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, "alongside-phone-calibration.json"); put(MediaStore.Downloads.MIME_TYPE, "application/json"); put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
        }
        val uri = c.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("Could not create the file in Downloads")
        (c.contentResolver.openOutputStream(uri) ?: error("Could not open the file")).use { it.write(out.toString(2).toByteArray(Charsets.UTF_8)) }
        return "Saved ${out.length()} model profile(s) to Downloads/alongside-phone-calibration.json. Import it in the desktop app's Nodes screen."
    }
}
