package com.chase.companion

/**
 * Agent -> model control, pure Kotlin. A line-for-line port of desktop/shared/control.js and player.js; both are checked
 * against desktop/test/control-vectors.json. The model writes bracketed commands in its reply; every value is validated
 * against the rig limits, and anything unknown is dropped with a warning.
 */
internal class BodyAction(val type: String, val id: String, val frames: List<RigFrame>, val speed: Double)
internal class ControlResult(val text: String, val actions: List<BodyAction>, val warnings: List<String>)

internal object BodyControlCore {
    const val MAX_FRAME_SECONDS = 4.0
    const val MAX_ACTIONS = 6
    private val tag = Regex("\\[(GESTURE|MOVE|GAZE|BLINK|RESET)\\b:?\\s*([^\\]\\n]*)\\]", RegexOption.IGNORE_CASE)
    private val kvRe = Regex("^([a-z]+)=(-?\\d+(?:\\.\\d+)?)$", RegexOption.IGNORE_CASE)
    private fun clamp(v: Double, lo: Double, hi: Double) = minOf(hi, maxOf(lo, v))
    private fun key(s: String) = s.lowercase().replace(Regex("[^a-z0-9]"), "")

    fun restOf(node: String): DoubleArray = RoxanneRigData.rest[node] ?: doubleArrayOf(0.0, 0.0, 0.0)

    /** Per-node limits from the shared calibration profile (6 numbers, NaN where an axis has no saved limit). Empty = the built-in limits. */
    @Volatile var limitOverrides: Map<String, DoubleArray> = emptyMap()

    fun clampOffset(node: String, xyz: DoubleArray): DoubleArray? {
        val lim = RoxanneRigData.limits[node] ?: return null
        val ov = limitOverrides[node]
        return DoubleArray(3) { i ->
            val lo = ov?.get(2 * i)?.takeIf { !it.isNaN() } ?: lim[2 * i]; val hi = ov?.get(2 * i + 1)?.takeIf { !it.isNaN() } ?: lim[2 * i + 1]
            clamp(if (xyz[i].isFinite()) xyz[i] else 0.0, lo, hi)
        }
    }

    fun resolveNode(name: String): String? {
        val k = key(name)
        RoxanneRigData.aliases[k]?.let { return it }
        return RoxanneRigData.limits.keys.firstOrNull { key(it) == k }
    }

    private fun parseArgs(arg: String): Pair<String, LinkedHashMap<String, Double>> {
        val kv = LinkedHashMap<String, Double>(); val words = ArrayList<String>()
        for (tok in arg.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }) {
            val m = kvRe.matchEntire(tok)
            if (m != null) kv[m.groupValues[1].lowercase()] = m.groupValues[2].toDouble() else if (kv.isEmpty()) words.add(tok)
        }
        return words.joinToString(" ") to kv
    }

    private fun moveAction(arg: String, warnings: MutableList<String>): BodyAction? {
        val (words, kv) = parseArgs(arg)
        val node = resolveNode(words) ?: run { warnings.add("MOVE: unknown or uncontrollable joint \"$words\""); return null }
        val rest = restOf(node); val delta = DoubleArray(3); val sem = RoxanneRigData.semantic[node] ?: emptyMap(); var any = false
        for ((name, value) in kv) {
            if (name == "hold" || name == "move") continue
            val s = sem[name]
            if (s != null) { delta[s.first] += s.second * value; any = true }
            else if (name == "x" || name == "y" || name == "z") { delta["xyz".indexOf(name)] += value; any = true }
            else warnings.add("MOVE $node: unknown axis \"$name\"")
        }
        if (!any) { warnings.add("MOVE $node: no usable axis values"); return null }
        val asked = DoubleArray(3) { rest[it] + delta[it] }
        val target = clampOffset(node, asked) ?: return null
        if (target.indices.any { target[it] != asked[it] }) warnings.add("MOVE $node: clamped to limits")
        val move = clamp(kv["move"] ?: 0.6, 0.1, MAX_FRAME_SECONDS); val hold = clamp(kv["hold"] ?: 1.0, 0.0, MAX_FRAME_SECONDS)
        return BodyAction("animation", "move:$node", listOf(RigFrame(move, hold, mapOf(node to target))), 1.0)
    }

    private fun gazeAction(arg: String): BodyAction {
        val kv = parseArgs(arg).second
        val right = kv["right"]?.takeIf { it.isFinite() } ?: 0.0; val up = kv["up"]?.takeIf { it.isFinite() } ?: 0.0
        val nodes = LinkedHashMap<String, DoubleArray>()
        for (eye in RoxanneRigData.eyes) { val r = restOf(eye); nodes[eye] = clampOffset(eye, doubleArrayOf(r[0] - up, r[1] - right, r[2]))!! }
        return BodyAction("animation", "gaze", listOf(RigFrame(clamp(kv["move"] ?: 0.25, 0.1, MAX_FRAME_SECONDS), clamp(kv["hold"] ?: 1.5, 0.0, MAX_FRAME_SECONDS), nodes)), 1.0)
    }

    private fun blinkAction(): BodyAction {
        val nodes = LinkedHashMap<String, DoubleArray>()
        for (n in RoxanneRigData.upperLids) nodes[n] = doubleArrayOf(RoxanneRigData.UPPER_CLOSED, 0.0, 0.0)
        for (n in RoxanneRigData.lowerLids) nodes[n] = doubleArrayOf(RoxanneRigData.LOWER_CLOSED, 0.0, 0.0)
        return BodyAction("animation", "blink", listOf(RigFrame(0.1, 0.05, nodes)), 1.0)
    }

    private fun gestureAction(arg: String, warnings: MutableList<String>): BodyAction? {
        val name = key(arg)
        val g = RoxanneRigData.gestures.firstOrNull { key(it.name) == name } ?: run { warnings.add("GESTURE: unknown gesture \"${arg.trim()}\""); return null }
        val frames = g.frames.map { f ->
            val nodes = LinkedHashMap<String, DoubleArray>()
            for ((n, xyz) in f.nodes) clampOffset(n, xyz)?.let { nodes[n] = it }
            RigFrame(clamp(f.move, 0.1, MAX_FRAME_SECONDS), clamp(f.hold, 0.0, MAX_FRAME_SECONDS), nodes)
        }
        return BodyAction("animation", "gesture:${g.name}", frames, g.speed)
    }

    fun parse(reply: String): ControlResult {
        val actions = ArrayList<BodyAction>(); val warnings = ArrayList<String>()
        val text = tag.replace(reply) { m ->
            val cmd = m.groupValues[1]; val arg = m.groupValues[2]
            if (actions.size >= MAX_ACTIONS) { warnings.add("dropped $cmd: more than $MAX_ACTIONS actions in one reply"); return@replace "" }
            val a = when (cmd.uppercase()) {
                "MOVE" -> moveAction(arg, warnings); "GAZE" -> gazeAction(arg); "BLINK" -> blinkAction()
                "GESTURE" -> gestureAction(arg, warnings); else -> BodyAction("reset", "reset", emptyList(), 1.0)
            }
            if (a != null) actions.add(a)
            ""
        }.replace(Regex("[ \\t]+\\n"), "\n").replace(Regex(" {2,}"), " ").trim()
        return ControlResult(text, actions, warnings)
    }

    /** Prompt text telling the model what it can do (short; phone models are small). */
    fun describe(): String = listOf(
        "You can move your own body. Put commands in square brackets anywhere in your reply; they are never shown or spoken. Use them sparingly.",
        "[GESTURE: name] — one of: ${RoxanneRigData.gestures.joinToString(", ") { it.name }}.",
        "[MOVE: joint axis=degrees hold=seconds] — joints: ${RoxanneRigData.aliases.keys.joinToString(", ")}. For neck, head, spine and chest use nod (+ is down), turn (+ is toward the viewer's right) and tilt; other joints take x, y, z. Use small values.",
        "[GAZE: right=degrees up=degrees]; [BLINK]; [RESET].",
    ).joinToString("\n")

    /** Canonical text form, used by the shared test vectors. */
    fun canon(a: BodyAction): String = "${a.type}|${a.id}|${"%.3f".format(java.util.Locale.ROOT, a.speed)}|" + a.frames.joinToString(";") { f ->
        "%.3f,%.3f,".format(java.util.Locale.ROOT, f.move, f.hold) + f.nodes.entries.sortedBy { it.key }.joinToString(",") { (n, v) -> "$n=" + v.joinToString("/") { "%.3f".format(java.util.Locale.ROOT, it) } }
    }
}

/** Plays actions on the rig. Same rules as desktop/shared/player.js: an animation owns the joints it touches, others wait, and every one starts and ends at rest. */
internal class BodyPlayer(private val maxQueue: Int = 8) {
    private class Pending(val action: BodyAction, val nodes: Set<String>)
    private class PFrame(val move: Double, val hold: Double, val pose: Map<String, DoubleArray>)
    private class Run(val nodes: Set<String>, val frames: List<PFrame>, val start: Map<String, DoubleArray>, var elapsed: Double, val speed: Double)
    class Tick(val pose: Map<String, DoubleArray>, val released: List<String>)
    private val active = ArrayList<Run>(); private val queue = ArrayList<Pending>()

    fun running() = active.isNotEmpty() || queue.isNotEmpty()
    fun owns(node: String) = active.any { node in it.nodes }
    fun request(a: BodyAction): Boolean {
        val nodes = a.frames.flatMap { it.nodes.keys }.toSet()
        if (nodes.isEmpty() || queue.size >= maxQueue) return false
        queue.add(Pending(a, nodes)); return true
    }
    fun cancelAll(): List<String> { val owned = active.flatMap { it.nodes }; active.clear(); queue.clear(); return owned }

    private fun smooth(t: Double) = t * t * (3 - 2 * t)
    private fun blend(run: Run, a: Map<String, DoubleArray>, b: Map<String, DoubleArray>, t: Double): Map<String, DoubleArray> {
        val o = LinkedHashMap<String, DoubleArray>()
        for (n in run.nodes) { val x = a[n] ?: BodyControlCore.restOf(n); val y = b[n] ?: BodyControlCore.restOf(n); o[n] = DoubleArray(3) { x[it] + (y[it] - x[it]) * t } }
        return o
    }

    fun tick(dt: Double, current: () -> Map<String, DoubleArray>): Tick {
        val pose = LinkedHashMap<String, DoubleArray>(); val released = ArrayList<String>()
        for (run in active.toList()) {
            run.elapsed += dt * run.speed
            var left = run.elapsed; var from = run.start; var out: Map<String, DoubleArray>? = null
            for (f in run.frames) {
                if (left < f.move) { out = blend(run, from, f.pose, smooth(left / f.move)); break }
                left -= f.move
                if (left < f.hold) { out = blend(run, f.pose, f.pose, 0.0); break }
                left -= f.hold; from = f.pose
            }
            if (out == null) { out = blend(run, from, from, 0.0); active.remove(run); released.addAll(run.nodes) }
            pose.putAll(out)
        }
        for (q in queue.toList()) {
            if (active.any { a -> a.nodes.any { it in q.nodes } }) continue
            queue.remove(q)
            val cur = current()
            fun full(p: Map<String, DoubleArray>) = q.nodes.associateWith { p[it] ?: BodyControlCore.restOf(it) }
            val rest = full(emptyMap())
            val frames = listOf(PFrame(0.25, 0.0, rest)) + q.action.frames.map { PFrame(it.move, it.hold, full(it.nodes)) } + listOf(PFrame(0.35, 0.0, rest))
            active.add(Run(q.nodes, frames, full(cur), 0.0, q.action.speed))
        }
        return Tick(pose, released)
    }
}
