import com.chase.companion.BodyControlCore
import com.chase.companion.BodyPlayer
import java.io.File

// Checks the Kotlin body-control port against desktop/test/control-vectors.json (uses J from Check.kt).
fun controlMain(path: String): Int {
    @Suppress("UNCHECKED_CAST")
    val root = J(File(path).readText()).value() as Map<String, List<Map<String, Any?>>>
    var bad = 0; var n = 0
    for (v in root["parse"]!!) { n++
        val r = BodyControlCore.parse(v["reply"] as String)
        val canon = r.actions.map { BodyControlCore.canon(it) }
        @Suppress("UNCHECKED_CAST") val wantActions = v["actions"] as List<String>
        @Suppress("UNCHECKED_CAST") val wantWarn = v["warnings"] as List<String>
        if (r.text != v["text"] || canon != wantActions || r.warnings != wantWarn) { bad++; println("FAIL parse ${v["reply"]}\n got text=${r.text} actions=$canon warn=${r.warnings}\n want text=${v["text"]} actions=$wantActions warn=$wantWarn") }
    }
    for (t in root["player"]!!) { n++
        val pl = BodyPlayer()
        for (a in BodyControlCore.parse(t["reply"] as String).actions) if (a.type == "animation") pl.request(a)
        @Suppress("UNCHECKED_CAST") val want = t["steps"] as List<String>
        for (i in 0 until 70) {
            val tk = pl.tick(0.1) { emptyMap() }
            val got = tk.pose.entries.sortedBy { it.key }.joinToString(",") { (k, v) -> "$k=" + v.joinToString("/") { "%.3f".format(java.util.Locale.ROOT, it) } } + "|" + tk.released.sorted().joinToString(",")
            if (got != want[i]) { bad++; println("FAIL player ${t["name"]} step $i\n got  $got\n want ${want[i]}"); break }
        }
    }
    println("control: $n checks, $bad failed"); return bad
}
