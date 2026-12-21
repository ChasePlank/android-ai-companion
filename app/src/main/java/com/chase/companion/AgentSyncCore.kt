package com.chase.companion

/**
 * Two-device sync of an agent's files (memory, chat history) through a private GitHub repo.
 * Pure Kotlin (no Android types) so it can be unit tested on a plain JVM. It must behave exactly like
 * desktop/server/sync.js; both are checked against desktop/test/sync-vectors.json.
 *
 * Every file is merged three ways (last-synced copy = base, this device = local, repo = remote), so edits made on
 * the phone and the desktop at the same time are combined. Nothing is deleted by a sync: when both sides changed the
 * same lines, both versions are kept.
 */
object AgentSyncCore {
    class Hunk(val s: Int, var e: Int, val lines: MutableList<String>)
    class MergeResult(val text: String, val conflicts: Int)

    private fun splitLines(t: String): MutableList<String> {
        if (t.isEmpty()) return mutableListOf()
        val a = t.split("\n").toMutableList()
        if (a.last() == "") a.removeAt(a.size - 1)
        return a
    }

    private fun joinLines(a: List<String>, nl: Boolean): String = if (a.isEmpty()) "" else a.joinToString("\n") + (if (nl) "\n" else "")

    /** Hunks that turn [base] into [side]: base[s until e] is replaced by lines. */
    fun hunks(base: List<String>, side: List<String>): List<Hunk> {
        var p = 0
        while (p < base.size && p < side.size && base[p] == side[p]) p++
        var q = 0
        while (q < base.size - p && q < side.size - p && base[base.size - 1 - q] == side[side.size - 1 - q]) q++
        val b = base.subList(p, base.size - q)
        val t = side.subList(p, side.size - q)
        if (b.isEmpty() && t.isEmpty()) return emptyList()
        val n = b.size
        val m = t.size
        if (n.toLong() * m > 25_000_000L) return listOf(Hunk(p, p + n, t.toMutableList()))
        val w = m + 1
        val l = IntArray((n + 1) * w)
        for (i in n - 1 downTo 0) for (j in m - 1 downTo 0) {
            l[i * w + j] = if (b[i] == t[j]) l[(i + 1) * w + j + 1] + 1 else maxOf(l[(i + 1) * w + j], l[i * w + j + 1])
        }
        val out = ArrayList<Hunk>()
        var i = 0
        var j = 0
        var cur: Hunk? = null
        while (i < n || j < m) {
            if (i < n && j < m && b[i] == t[j]) { cur?.let { out.add(it) }; cur = null; i++; j++; continue }
            if (cur == null) cur = Hunk(p + i, p + i, mutableListOf())
            if (j < m && (i >= n || l[i * w + j + 1] >= l[(i + 1) * w + j])) { cur.lines.add(t[j]); j++ } else { cur.e++; i++ }
        }
        cur?.let { out.add(it) }
        return out
    }

    private fun applyIn(base: List<String>, s: Int, e: Int, hs: List<Hunk>): List<String> {
        val out = ArrayList<String>()
        var c = s
        for (h in hs) { out.addAll(base.subList(c, h.s)); out.addAll(h.lines); c = h.e }
        out.addAll(base.subList(c, e))
        return out
    }

    /** Three-way line merge of [aText] (remote) and [bText] (local) against [baseText]. */
    fun merge3(baseText: String, aText: String, bText: String): MergeResult {
        val nl = baseText.endsWith("\n") || aText.endsWith("\n") || bText.endsWith("\n")
        val base = splitLines(baseText)
        val ha = hunks(base, splitLines(aText))
        val hb = hunks(base, splitLines(bText))
        val out = ArrayList<String>()
        var pos = 0
        var i = 0
        var j = 0
        var conflicts = 0
        while (i < ha.size || j < hb.size) {
            val x = ha.getOrNull(i)
            val y = hb.getOrNull(j)
            val first = if (y == null || (x != null && x.s <= y.s)) 'a' else 'b'
            val seed = if (first == 'a') ha[i++] else hb[j++]
            var regS = seed.s
            var regE = seed.e
            val ra = ArrayList<Hunk>()
            val rb = ArrayList<Hunk>()
            (if (first == 'a') ra else rb).add(seed)
            while (true) {
                val nx = ha.getOrNull(i)
                val ny = hb.getOrNull(j)
                fun joins(h: Hunk?) = h != null && (h.s < regE || (h.s == regE && (h.e == h.s || regS == regE)))
                if (joins(nx) && (!joins(ny) || nx!!.s <= ny!!.s)) { ra.add(nx!!); regE = maxOf(regE, nx.e); i++ }
                else if (joins(ny)) { rb.add(ny!!); regE = maxOf(regE, ny.e); j++ }
                else break
            }
            out.addAll(base.subList(pos, regS))
            pos = regE
            val at = applyIn(base, regS, regE, ra)
            val bt = applyIn(base, regS, regE, rb)
            if (rb.isEmpty()) out.addAll(at)
            else if (ra.isEmpty()) out.addAll(bt)
            else if (at == bt) out.addAll(at)
            else {
                val aReal = ra.any { it.e > it.s }
                val bReal = rb.any { it.e > it.s }
                if (aReal && bReal) conflicts++ else if (regS != regE || aReal || bReal) conflicts++
                val seen = at.filter { it.trim().isNotEmpty() }.toHashSet()
                out.addAll(at)
                out.addAll(bt.filter { it.trim().isEmpty() || it !in seen })
            }
        }
        out.addAll(base.subList(pos, base.size))
        return MergeResult(joinLines(out, nl), conflicts)
    }

    class Row(val raw: String, val ts: Double, val id: String, val n: Int)

    /** JSONL history: union by id (else by whole line), oldest first. [parse] returns (id, ts) for a JSON object line, else null. */
    fun mergeJsonl(aText: String, bText: String, parse: (String) -> Pair<String, Double>?): String {
        val seen = HashSet<String>()
        val rows = ArrayList<Row>()
        for (raw in splitLines(aText) + splitLines(bText)) {
            var key = raw
            var ts = 0.0
            var id = ""
            parse(raw)?.let { (i, t) -> id = i; ts = t; if (id.isNotEmpty()) key = "id:$id" }
            if (!seen.add(key)) continue
            rows.add(Row(raw, ts, id, rows.size))
        }
        val sorted = rows.sortedWith(Comparator { x, y ->
            val c = x.ts.compareTo(y.ts)
            if (c != 0) c else { val d = x.id.compareTo(y.id); if (d != 0) d else x.n.compareTo(y.n) }
        })
        return if (sorted.isEmpty()) "" else sorted.joinToString("\n") { it.raw } + "\n"
    }

    private val stampRe = Regex("\"updatedAt\"\\s*:\\s*(\\d+)")
    private fun stamp(t: String): Long = stampRe.find(t)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
    /** Whole-file "newest edit wins" for small JSON files such as calibration profiles. Ties keep the remote copy. */
    fun newestWins(local: String, remote: String): String = if (stamp(local) > stamp(remote)) local else remote

    /** Decides the merged content of one file. Missing files are null. Returns null when the file is missing on both sides. */
    fun resolve(base: String?, local: String?, remote: String?, jsonl: Boolean, parse: (String) -> Pair<String, Double>?, newest: Boolean = false): MergeResult? {
        if (local == remote) return local?.let { MergeResult(it, 0) }
        if (local == null) return MergeResult(remote!!, 0)
        if (remote == null) return MergeResult(local, 0)
        if (jsonl) return MergeResult(mergeJsonl(remote, local, parse), 0)
        if (newest) return MergeResult(newestWins(local, remote), 0)
        if (local == base) return MergeResult(remote, 0)
        if (remote == base) return MergeResult(local, 0)
        return merge3(base ?: "", remote, local)
    }

    class SyncConflict(msg: String) : Exception(msg)

    interface Files { fun list(): List<String>; fun read(path: String): String?; fun write(path: String, text: String) }
    interface Remote { fun list(): List<String>; fun get(path: String): String?; fun put(path: String, text: String, message: String) }

    class Report(var pulled: Int = 0, var pushed: Int = 0, var merged: Int = 0, var conflicts: Int = 0, var files: Int = 0)

    /** Removes JSONL rows whose ts is at or before [cut] (a cleared chat must not come back through the merge). */
    fun dropOld(text: String, cut: Long): String = text.split("\n").filter { it.isNotBlank() }.filter { l -> try { org.json.JSONObject(l).optDouble("ts", Double.MAX_VALUE) > cut } catch (e: Exception) { true } }.joinToString("") { it + "\n" }
    fun syncAll(local: Files, bases: Files, remote: Remote, device: String, parse: (String) -> Pair<String, Double>?, tries: Int = 3, cutoff: ((String) -> Long)? = null): Report {
        val remotePaths = remote.list()
        val paths = (local.list() + remotePaths).toSortedSet().toList()
        val rep = Report(files = paths.size)
        for (p in paths) {
            val jsonl = p.endsWith(".jsonl")
            var attempt = 0
            while (true) {
                val rem = if (p in remotePaths || attempt > 0) remote.get(p) else null
                val loc = local.read(p)
                val base = bases.read(p)
                val cut = if (jsonl && cutoff != null) cutoff(p) else 0L
                val r = resolve(base, if (cut > 0 && loc != null) dropOld(loc, cut) else loc, if (cut > 0 && rem != null) dropOld(rem, cut) else rem, jsonl, parse, p.endsWith(".json")) ?: break
                try {
                    if (r.text != rem) remote.put(p, r.text, "sync $p from $device")
                    if (r.text != loc) { local.write(p, r.text); rep.pulled++ }
                    if (r.text != rem) rep.pushed++
                    if (loc != null && rem != null && r.text != loc && r.text != rem) rep.merged++
                    rep.conflicts += r.conflicts
                    bases.write(p, r.text)
                    break
                } catch (e: SyncConflict) {
                    attempt++
                    if (attempt >= tries) throw e
                }
            }
        }
        return rep
    }
}
