import com.chase.companion.AgentSyncCore
import java.io.File

// Tiny JSON reader for the test vectors only (the app uses org.json).
class J(val s: String) {
    var i = 0
    fun ws() { while (i < s.length && s[i].isWhitespace()) i++ }
    fun value(): Any? { ws(); return when (s[i]) {
        '{' -> { i++; val m = LinkedHashMap<String, Any?>(); ws(); if (s[i] == '}') { i++; return m }
            while (true) { ws(); val k = str(); ws(); i++; m[k] = value(); ws(); if (s[i] == ',') { i++; continue }; i++; break }; m }
        '[' -> { i++; val l = ArrayList<Any?>(); ws(); if (s[i] == ']') { i++; return l }
            while (true) { l.add(value()); ws(); if (s[i] == ',') { i++; continue }; i++; break }; l }
        '"' -> str()
        else -> { val st = i; while (i < s.length && s[i] !in ",}] \n") i++; val t = s.substring(st, i); t.toIntOrNull() ?: t.toDouble() }
    } }
    fun str(): String { i++; val sb = StringBuilder(); while (s[i] != '"') { if (s[i] == '\\') { i++; when (s[i]) { 'n' -> sb.append('\n'); 't' -> sb.append('\t'); 'u' -> { sb.append(s.substring(i + 1, i + 5).toInt(16).toChar()); i += 4 }; else -> sb.append(s[i]) } } else sb.append(s[i]); i++ }; i++; return sb.toString() }
}

val parse: (String) -> Pair<String, Double>? = { raw ->
    val id = Regex("\"id\"\\s*:\\s*\"([^\"]*)\"").find(raw)?.groupValues?.get(1)
    val ts = Regex("\"ts\"\\s*:\\s*([0-9.]+)").find(raw)?.groupValues?.get(1)?.toDouble() ?: 0.0
    if (raw.trimStart().startsWith("{")) Pair(id ?: "", ts) else null
}

fun main(args: Array<String>) {
    @Suppress("UNCHECKED_CAST")
    val root = J(File(args[0]).readText()).value() as Map<String, List<Map<String, Any?>>>
    var bad = 0; var n = 0
    for (v in root["merge3"]!!) { n++
        val r = AgentSyncCore.merge3(v["base"] as String, v["remote"] as String, v["local"] as String)
        val want = v["conflicts"].toString().toDouble().toInt()
        if (r.text != v["text"] || r.conflicts != want) { bad++; println("FAIL merge3 ${v["name"]}: got ${r.text.replace("\n", "\\n")} c=${r.conflicts}, want ${(v["text"] as String).replace("\n", "\\n")} c=$want") }
    }
    for (v in root["jsonl"]!!) { n++
        val r = AgentSyncCore.mergeJsonl(v["a"] as String, v["b"] as String, parse)
        if (r != v["out"]) { bad++; println("FAIL jsonl ${v["name"]}: got ${r.replace("\n", "\\n")}") }
    }
    for (v in root["newest"] ?: emptyList()) { n++
        val r = AgentSyncCore.newestWins(v["local"] as String, v["remote"] as String)
        if (r != v["out"]) { bad++; println("FAIL newest ${v["name"]}: got $r") }
    }
    // two devices converge
    class Mem(val m: MutableMap<String, String> = sortedMapOf()) : AgentSyncCore.Files { override fun list() = m.keys.toList(); override fun read(path: String) = m[path]; override fun write(path: String, text: String) { m[path] = text } }
    val rem = Mem(); val remote = object : AgentSyncCore.Remote { override fun list() = rem.list(); override fun get(path: String) = rem.read(path); override fun put(path: String, text: String, message: String) = rem.write(path, text) }
    val phone = Mem(sortedMapOf("memory.md" to "likes tea\n")); val pb = Mem(); val desk = Mem(); val db = Mem()
    AgentSyncCore.syncAll(phone, pb, remote, "phone", parse); AgentSyncCore.syncAll(desk, db, remote, "desk", parse)
    phone.m["memory.md"] += "phone note\n"; desk.m["memory.md"] += "desk note\n"
    desk.m["history/2026-12.jsonl"] = "{\"id\":\"d1\",\"ts\":5}\n"; phone.m["history/2026-12.jsonl"] = "{\"id\":\"p1\",\"ts\":4}\n"
    AgentSyncCore.syncAll(phone, pb, remote, "phone", parse); AgentSyncCore.syncAll(desk, db, remote, "desk", parse); AgentSyncCore.syncAll(phone, pb, remote, "phone", parse)
    n++; if (phone.m != desk.m || !phone.m["memory.md"]!!.contains("phone note") || !phone.m["memory.md"]!!.contains("desk note") || phone.m["history/2026-12.jsonl"] != "{\"id\":\"p1\",\"ts\":4}\n{\"id\":\"d1\",\"ts\":5}\n") { bad++; println("FAIL converge $phone.m ${desk.m}") }
    println("$n checks, $bad failed")
    val c = if (args.size > 1) controlMain(args[1]) else 0
    if (bad + c > 0) kotlin.system.exitProcess(1)
}
