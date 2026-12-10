package com.chase.companion

import android.opengl.Matrix
import com.google.android.filament.utils.ModelViewer

/**
 * Lets the agent move Roxanne's body in the floating avatar. Replies carry bracket commands ([GESTURE: wave], [MOVE: head nod=10]);
 * [process] strips and queues them, and [update] (called every frame from the overlay, after the idle animator) writes the joints.
 * Rules and limits come from the shared rig (see BodyControlCore); the idle animator keeps blinking/gazing when nothing is playing.
 */
internal object BodyControl {
    private val lock = Any()
    private val player = BodyPlayer()
    private val applied = HashMap<String, DoubleArray>()
    private class Joint(val instance: Int, val base: FloatArray, val authored: FloatArray)
    private var owner: ModelViewer? = null
    private var joints: Map<String, Joint> = emptyMap()
    private var lastTime = 0L

    fun isRoxanne(name: String) = name == "Roxanne" || name == "Roxy"
    /** Extra system-prompt text; empty for other characters. */
    private fun savedList(): String = PhoneAgentTools.animationNames().let { if (it.isEmpty()) "" else " (saved: " + it.take(30).joinToString(", ") + ")" }
    fun help(name: String): String = if (isRoxanne(name)) "\n\n" + BodyControlCore.describe() +
        "\nYou can change the scene behind you with [BACKGROUND: name] (theme default, night, sunset, meadow, studio, white, black, or an image the user imported) when it fits the mood or the user asks." +
        "\n[ANIMATE: name | joint axis=deg joint axis=deg move=seconds hold=seconds | next frame] creates, or if the name exists edits, an animation, plays it and saves it (up to 12 frames, angles relative to rest like MOVE); say what you made or changed. Saved animations play with [GESTURE: name]" + savedList() + "." +
        "\nWhen asked to do a dance or pose you do not know, look it up with the web tools first, then build it." +
        "\nOnly when the user asks for a limit or range: [SETLIMIT: joint axis=min..max] and [CLEARLIMIT: joint axis] change how far you will move that joint." else ""

    /** Removes control tags from [reply], queues the movements, and returns the text to show or speak. */
    fun process(name: String, reply: String): String {
        if (!isRoxanne(name)) return reply
        val backgroundTag = Regex("\\[BACKGROUND\\b:?\\s*([^\\]\\n]*)\\]", RegexOption.IGNORE_CASE)
        backgroundTag.findAll(reply).forEach { PhoneBackground.fromAgent(it.groupValues[1].trim()) }
        val cleaned = backgroundTag.replace(reply, "").replace(Regex("[ \\t]+\\n"), "\n").trim()
        val extra = PhoneAgentTools.process(cleaned)
        val shown = processBody(extra.text, reply)
        if (extra.actions.isNotEmpty()) synchronized(lock) { extra.actions.forEach { player.request(it) } }
        if (extra.notes.isEmpty()) return shown
        return (if (shown == "…") "" else shown + "\n\n") + extra.notes.joinToString(" ")
    }
    private fun processBody(reply: String, original: String): String {
        val r = BodyControlCore.parse(reply)
        if (r.actions.isEmpty() && r.warnings.isEmpty() && r.text == reply.trim()) return if (reply == original) reply else reply.ifEmpty { "…" }
        val moves = r.actions.filter { it.id.startsWith("move:") }; if (moves.size >= 2) PhoneAgentTools.autoSave(moves)
        synchronized(lock) {
            for (a in r.actions) if (a.type == "reset") player.cancelAll().forEach { pendingRestore.add(it) } else player.request(a)
        }
        return r.text.ifEmpty { "…" }
    }
    private val pendingRestore = HashSet<String>()

    private fun rotated(m: FloatArray, x: Double, y: Double, z: Double): FloatArray {
        val out = m.copyOf()
        if (x != 0.0) Matrix.rotateM(out, 0, x.toFloat(), 1f, 0f, 0f)
        if (y != 0.0) Matrix.rotateM(out, 0, y.toFloat(), 0f, 1f, 0f)
        if (z != 0.0) Matrix.rotateM(out, 0, z.toFloat(), 0f, 0f, 1f)
        return out
    }

    private fun cache(v: ModelViewer): Map<String, Joint> {
        val asset = v.asset ?: return emptyMap(); val tm = v.engine.transformManager; val out = HashMap<String, Joint>()
        val names = RoxanneRigData.limits.keys
        for (e in asset.entities) {
            val name = asset.getName(e) ?: continue
            if (name !in names) continue
            val inst = tm.getInstance(e); if (inst == 0) continue
            val base = FloatArray(16).also { tm.getTransform(inst, it) }
            // The cached transform already contains the calibrated rest offset; undo it to recover the authored transform.
            val r = BodyControlCore.restOf(name); val a = base.copyOf()
            if (r[2] != 0.0) Matrix.rotateM(a, 0, (-r[2]).toFloat(), 0f, 0f, 1f)
            if (r[1] != 0.0) Matrix.rotateM(a, 0, (-r[1]).toFloat(), 0f, 1f, 0f)
            if (r[0] != 0.0) Matrix.rotateM(a, 0, (-r[0]).toFloat(), 1f, 0f, 0f)
            out[name] = Joint(inst, base, a)
        }
        return out
    }

    /** Call every frame on the render thread, after the idle animator and before bone matrices are updated. */
    fun update(v: ModelViewer, time: Long, enabled: Boolean) {
        if (!enabled) { synchronized(lock) { if (player.running()) player.cancelAll() }; return }
        synchronized(lock) {
            if (!player.running() && pendingRestore.isEmpty()) { lastTime = 0L; return }
            if (owner !== v) { owner = v; joints = cache(v); applied.clear(); player.cancelAll(); lastTime = 0L; pendingRestore.clear(); return }
            val tm = v.engine.transformManager
            val dt = if (lastTime == 0L) 0.0 else ((time - lastTime) / 1e9).coerceIn(0.0, 0.5); lastTime = time
            val tick = player.tick(dt) { applied.toMap() }
            for ((n, off) in tick.pose) { val j = joints[n] ?: continue; tm.setTransform(j.instance, rotated(j.authored, off[0], off[1], off[2])); applied[n] = off }
            for (n in tick.released + pendingRestore) { joints[n]?.let { tm.setTransform(it.instance, it.base) }; applied.remove(n) }
            pendingRestore.clear()
        }
    }
}
