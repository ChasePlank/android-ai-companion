package com.chase.companion

import android.content.Context

/** Every character. The pickers list only the base models; a hidden variant exists for some and is offered only while the
 *  relationship with that character is Lover (1000-1099). The player chooses to swap; it never swaps by itself, and it
 *  drops back to the base model the moment the relationship leaves Lover. Fexa's base model is itself "fexa_blush_alt_nude". */
internal object CharacterCatalog {
    val names = listOf("Roxanne", "Fexa", "Loona", "Bonfie", "Chiku", "Fredina", "Glamrock Chica", "Diane Foxington", "Marie")
    val files = listOf("roxanne_wolf_security_breach.glb", "fexa_blush_alt_nude.glb", "loona.glb", "bonfie (1).glb", "classic_chiku.glb", "fredina_cally3d.glb", "glamrock_chica.glb", "km_diane_foxington_bikini_2.glb", "marie_blender.glb")
    val variants: List<String?> = listOf(null, null, null, "bonfie_nsfw_blender.glb", "chiku_nude.glb", "fredina_nude_fnia.glb", null, null, "marie_nsfw.glb")
    /** Roxanne, Fexa and Loona sit in assets/; every other model is staged by tools/prepare_node_variants.py into assets/inspection/. */
    fun assetPath(file: String) = if (file in files.take(3)) file else "inspection/$file"
    /** Every file the build must bundle. */
    val bundled: List<String> get() = files + variants.filterNotNull()
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("alongside_variant_v1", Context.MODE_PRIVATE)
    fun unlocked(c: Context, i: Int): Boolean = variants.getOrNull(i) != null && Relationship.isLover(Relationship.effective(c, names[i]))
    /** Leaves the variant behind (and forgets the choice) when the relationship is no longer Lover. Returns true if it changed. */
    fun enforce(c: Context, i: Int): Boolean {
        if (!prefs(c).getBoolean("on:${names[i]}", false) || unlocked(c, i)) return false
        prefs(c).edit().putBoolean("on:${names[i]}", false).apply(); return true
    }
    fun wantsVariant(c: Context, i: Int) = unlocked(c, i) && prefs(c).getBoolean("on:${names[i]}", false)
    fun setVariant(c: Context, i: Int, on: Boolean) { prefs(c).edit().putBoolean("on:${names[i]}", on && unlocked(c, i)).apply() }
    fun activeFile(c: Context, i: Int): String = if (wantsVariant(c, i)) variants[i]!! else files[i]
    fun enforceAll(c: Context): Boolean = names.indices.fold(false) { changed, i -> enforce(c, i) or changed }
    fun reset(c: Context) { prefs(c).edit().clear().apply() }
}
