package com.chase.companion

import android.graphics.PixelFormat
import android.view.SurfaceView
import android.view.View
import com.google.android.filament.Renderer
import com.google.android.filament.android.UiHelper
import com.google.android.filament.gltfio.AssetLoader
import com.google.android.filament.gltfio.FilamentAsset
import com.google.android.filament.gltfio.ResourceLoader
import com.google.android.filament.gltfio.UbershaderProvider
import com.google.android.filament.utils.Manipulator
import com.google.android.filament.utils.ModelViewer
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * The saved scene (SceneStore) as real 3D objects in the phone's Filament views, behind the character. The props are written into a small in-memory GLB and
 * loaded through the same glTF loader as the character, so they get proper lighting. The 2D backdrop is the view behind a see-through surface.
 * Same placement as the desktop (shared/scene.js), scaled for the phone's unit-cube character (about 2 units tall, feet at -1).
 */
internal object Scene3D {
    private const val K = 0.7f    // scene units to world units (desktop uses 0.6 for a taller character in metres)
    private const val FLOOR = -1f
    private class M(val pos: FloatArray, val nrm: FloatArray, val idx: ShortArray)

    private fun box(w: Float, h: Float, d: Float): M {
        val p = ArrayList<Float>(); val n = ArrayList<Float>(); val i = ArrayList<Short>()
        // normal, then two in-plane axes (u, v) with u x v = normal, so the winding faces outwards
        val faces = listOf(
            floatArrayOf(0f, 0f, 1f, 1f, 0f, 0f, 0f, 1f, 0f), floatArrayOf(0f, 0f, -1f, -1f, 0f, 0f, 0f, 1f, 0f),
            floatArrayOf(1f, 0f, 0f, 0f, 0f, -1f, 0f, 1f, 0f), floatArrayOf(-1f, 0f, 0f, 0f, 0f, 1f, 0f, 1f, 0f),
            floatArrayOf(0f, 1f, 0f, 1f, 0f, 0f, 0f, 0f, -1f), floatArrayOf(0f, -1f, 0f, 1f, 0f, 0f, 0f, 0f, 1f))
        val ext = floatArrayOf(w / 2, h / 2, d / 2)
        for (f in faces) {
            val base = (p.size / 3).toShort()
            for ((a, b) in listOf(-1 to -1, 1 to -1, 1 to 1, -1 to 1)) {
                for (k in 0 until 3) p.add((f[k] + f[3 + k] * a + f[6 + k] * b) * ext[k])
                n.add(f[0]); n.add(f[1]); n.add(f[2])
            }
            for (k in shortArrayOf(0, 1, 2, 0, 2, 3)) i.add((base + k).toShort())
        }
        return M(p.toFloatArray(), n.toFloatArray(), i.toShortArray())
    }
    private fun sphere(r: Float): M {
        val p = ArrayList<Float>(); val n = ArrayList<Float>(); val i = ArrayList<Short>(); val la = 12; val lo = 20
        for (a in 0..la) { val th = PI * a / la; for (b in 0..lo) { val ph = 2 * PI * b / lo; val x = (sin(th) * cos(ph)).toFloat(); val y = cos(th).toFloat(); val z = (sin(th) * sin(ph)).toFloat(); p.add(x * r); p.add(y * r); p.add(z * r); n.add(x); n.add(y); n.add(z) } }
        for (a in 0 until la) for (b in 0 until lo) { val s = (a * (lo + 1) + b).toShort(); val t = (s + lo + 1).toShort(); i.add(s); i.add(t); i.add((s + 1).toShort()); i.add(t); i.add((t + 1).toShort()); i.add((s + 1).toShort()) }
        return M(p.toFloatArray(), n.toFloatArray(), i.toShortArray())
    }
    /** r0 at the bottom, r1 at the top (0 makes a cone); also used for the floor disc with a tiny height. */
    private fun round(r0: Float, r1: Float, h: Float, seg: Int = 24): M {
        val p = ArrayList<Float>(); val n = ArrayList<Float>(); val i = ArrayList<Short>(); val slope = (r0 - r1) / h
        for (b in 0..seg) { val ph = (2 * PI * b / seg); val c = cos(ph).toFloat(); val s = sin(ph).toFloat(); val l = Math.sqrt((1 + slope * slope).toDouble()).toFloat()
            p.add(c * r0); p.add(-h / 2); p.add(s * r0); n.add(c / l); n.add(slope / l); n.add(s / l)
            p.add(c * r1); p.add(h / 2); p.add(s * r1); n.add(c / l); n.add(slope / l); n.add(s / l) }
        for (b in 0 until seg) { val a = (b * 2).toShort(); i.add(a); i.add((a + 1).toShort()); i.add((a + 2).toShort()); i.add((a + 1).toShort()); i.add((a + 3).toShort()); i.add((a + 2).toShort()) }
        for ((top, r, y) in listOf(Triple(true, r1, h / 2), Triple(false, r0, -h / 2))) {
            if (r <= 0f) continue; val c = (p.size / 3).toShort(); p.add(0f); p.add(y); p.add(0f); n.add(0f); n.add(if (top) 1f else -1f); n.add(0f)
            for (b in 0..seg) { val ph = 2 * PI * b / seg; p.add(cos(ph).toFloat() * r); p.add(y); p.add(sin(ph).toFloat() * r); n.add(0f); n.add(if (top) 1f else -1f); n.add(0f) }
            for (b in 0 until seg) { if (top) { i.add(c); i.add((c + b + 2).toShort()); i.add((c + b + 1).toShort()) } else { i.add(c); i.add((c + b + 1).toShort()); i.add((c + b + 2).toShort()) } }
        }
        return M(p.toFloatArray(), n.toFloatArray(), i.toShortArray())
    }

    private fun rgb(hex: String) = floatArrayOf(Integer.parseInt(hex.substring(1, 3), 16) / 255f, Integer.parseInt(hex.substring(3, 5), 16) / 255f, Integer.parseInt(hex.substring(5, 7), 16) / 255f)
    // linear colour for glTF (the desktop feeds sRGB hex straight to three.js, which converts the same way)
    private fun lin(c: Float) = Math.pow(c.toDouble(), 2.2).toFloat()

    fun glb(scene: JSONObject): ByteArray {
        val kinds = linkedMapOf("box" to box(0.3f, 0.3f, 0.3f), "sphere" to sphere(0.17f), "cylinder" to round(0.15f, 0.15f, 0.34f), "cone" to round(0.18f, 0f, 0.36f), "panel" to box(0.6f, 0.45f, 0.02f), "floor" to round(2.6f, 2.6f, 0.01f, 48))
        val bin = java.io.ByteArrayOutputStream(); val views = JSONArray(); val acc = JSONArray(); val meshes = JSONArray(); val meshIndex = HashMap<String, Int>()
        fun pad() { while (bin.size() % 4 != 0) bin.write(0) }
        fun view(bytes: ByteArray, target: Int): Int { pad(); val off = bin.size(); bin.write(bytes); views.put(JSONObject().put("buffer", 0).put("byteOffset", off).put("byteLength", bytes.size).put("target", target)); return views.length() - 1 }
        fun floats(a: FloatArray) = ByteBuffer.allocate(a.size * 4).order(ByteOrder.LITTLE_ENDIAN).also { b -> a.forEach { b.putFloat(it) } }.array()
        val materials = JSONArray(); val nodes = JSONArray(); val sceneNodes = JSONArray()
        fun mat(hex: String, rough: Float): Int { val c = rgb(hex); materials.put(JSONObject().put("pbrMetallicRoughness", JSONObject().put("baseColorFactor", JSONArray(listOf(lin(c[0]), lin(c[1]), lin(c[2]), 1f))).put("metallicFactor", 0).put("roughnessFactor", rough.toDouble())).put("doubleSided", true)); return materials.length() - 1 }
        for ((k, m) in kinds) {
            val v = m.pos.toList().chunked(3); val mn = JSONArray(listOf(v.minOf { it[0] }, v.minOf { it[1] }, v.minOf { it[2] })); val mx = JSONArray(listOf(v.maxOf { it[0] }, v.maxOf { it[1] }, v.maxOf { it[2] }))
            val pv = view(floats(m.pos), 34962); val nv = view(floats(m.nrm), 34962)
            val ib = ByteBuffer.allocate(m.idx.size * 2).order(ByteOrder.LITTLE_ENDIAN).also { b -> m.idx.forEach { b.putShort(it) } }.array(); val iv = view(ib, 34963)
            acc.put(JSONObject().put("bufferView", pv).put("componentType", 5126).put("count", m.pos.size / 3).put("type", "VEC3").put("min", mn).put("max", mx))
            acc.put(JSONObject().put("bufferView", nv).put("componentType", 5126).put("count", m.nrm.size / 3).put("type", "VEC3"))
            acc.put(JSONObject().put("bufferView", iv).put("componentType", 5123).put("count", m.idx.size).put("type", "SCALAR"))
            meshIndex[k] = meshes.length(); val a0 = acc.length() - 3
            meshes.put(JSONObject().put("name", k).put("primitives", JSONArray().put(JSONObject().put("attributes", JSONObject().put("POSITION", a0).put("NORMAL", a0 + 1)).put("indices", a0 + 2))))
        }
        // one mesh per kind, one material per object: glTF binds the material to the primitive, so every object gets its own mesh entry that shares the accessors
        fun addNode(kind: String, hex: String, rough: Float, t: FloatArray, s: Float, ry: Float) {
            val src = meshes.getJSONObject(meshIndex[kind]!!).getJSONArray("primitives").getJSONObject(0)
            val prim = JSONObject(src.toString()).put("material", mat(hex, rough)); meshes.put(JSONObject().put("primitives", JSONArray().put(prim)))
            val h = ry * PI.toFloat() / 180f / 2f
            nodes.put(JSONObject().put("mesh", meshes.length() - 1).put("translation", JSONArray(listOf(t[0], t[1], t[2]))).put("scale", JSONArray(listOf(s, s, s))).put("rotation", JSONArray(listOf(0f, sin(h), 0f, cos(h)))))
            sceneNodes.put(nodes.length() - 1)
        }
        if (scene.getJSONObject("floor").getBoolean("on")) addNode("floor", scene.getJSONObject("floor").getString("color"), 1f, floatArrayOf(0f, FLOOR - 0.005f, 0f), 1.18f, 0f)
        val props = scene.getJSONArray("props")
        for (i in 0 until props.length()) {
            val p = props.getJSONObject(i); val s = p.getDouble("s").toFloat() * 1.6f * 1.18f
            addNode(p.getString("kind"), p.getString("color"), 0.7f, floatArrayOf(p.getDouble("x").toFloat() * K, FLOOR + (p.getDouble("y").toFloat() * 0.6f * 1.18f) + 0.17f * s, p.getDouble("z").toFloat() * K), s, p.getDouble("r").toFloat())
        }
        pad()
        val json = JSONObject().put("asset", JSONObject().put("version", "2.0")).put("scene", 0).put("scenes", JSONArray().put(JSONObject().put("nodes", sceneNodes))).put("nodes", nodes)
            .put("meshes", meshes).put("materials", materials).put("accessors", acc).put("bufferViews", views).put("buffers", JSONArray().put(JSONObject().put("byteLength", bin.size())))
        var js = json.toString().toByteArray(); val padn = (4 - js.size % 4) % 4; js += ByteArray(padn) { 0x20 }
        val b = bin.toByteArray(); val total = 12 + 8 + js.size + 8 + b.size
        val out = ByteBuffer.allocate(total).order(ByteOrder.LITTLE_ENDIAN)
        out.putInt(0x46546C67).putInt(2).putInt(total).putInt(js.size).putInt(0x4E4F534A).put(js).putInt(b.size).putInt(0x004E4942).put(b)
        return out.array()
    }

    /** A viewer whose surface lets the backdrop show through when this character has a scene; otherwise the same opaque viewer as before. */
    fun viewer(surface: SurfaceView, orbit: Manipulator, name: String, c: android.content.Context): ModelViewer {
        if (!SceneStore.has(c, name)) return ModelViewer(surfaceView = surface, manipulator = orbit)
        surface.setZOrderOnTop(true); surface.holder.setFormat(PixelFormat.TRANSLUCENT)
        val helper = UiHelper(UiHelper.ContextErrorPolicy.DONT_CHECK).apply { setOpaque(false) }
        return ModelViewer(surfaceView = surface, uiHelper = helper, manipulator = orbit)
    }

    /** Call right after the viewer is made. Sets the backdrop behind the surface and adds the props. Any failure leaves the plain black view. */
    fun finish(v: ModelViewer, surface: SurfaceView, name: String, c: android.content.Context) {
        if (!SceneStore.has(c, name)) return
        try {
            v.renderer.clearOptions = Renderer.ClearOptions().apply { clear = true; discard = true; clearColor = doubleArrayOf(0.0, 0.0, 0.0, 0.0) }
            v.view.blendMode = com.google.android.filament.View.BlendMode.TRANSLUCENT
            (surface.parent as? View)?.background = SceneStore.backdrop(c, name)
            val loader = AssetLoader(v.engine, UbershaderProvider(v.engine), com.google.android.filament.EntityManager.get())
            val asset: FilamentAsset = loader.createAsset(ByteBuffer.wrap(glb(SceneStore.load(c, name)))) ?: return
            ResourceLoader(v.engine).loadResources(asset)
            v.scene.addEntities(asset.entities)
        } catch (e: Throwable) { /* the character still shows without the scene */ }
    }
}
