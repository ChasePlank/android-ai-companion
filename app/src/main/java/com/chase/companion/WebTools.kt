package com.chase.companion

import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.URI
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder

/**
 * Web research for the phone's agent (the same two tools as desktop/server/web.js): search the web with DuckDuckGo (no key needed) and read a public page as plain text.
 * Pages are untrusted data. Addresses on private or local networks are refused, including after redirects.
 */
internal object WebTools {
    private const val UA = "Mozilla/5.0 (compatible; AlongsideCompanion/1.0)"
    private const val MAX_PAGE = 600_000

    private fun decode(s: String) = s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#x27;", "'").replace("&#39;", "'").replace("&nbsp;", " ")
    private fun strip(h: String) = decode(h.replace(Regex("<[^>]*>"), " ")).replace(Regex("\\s+"), " ").trim()

    fun privateAddress(a: InetAddress): Boolean {
        if (a.isAnyLocalAddress || a.isLoopbackAddress || a.isLinkLocalAddress || a.isSiteLocalAddress || a.isMulticastAddress) return true
        val b = a.address
        if (b.size == 4) { val x = b[0].toInt() and 255; val y = b[1].toInt() and 255; return x == 0 || (x == 100 && y in 64..127) || x >= 224 }
        return (b[0].toInt() and 0xfe) == 0xfc // fc00::/7
    }

    fun checkUrl(u: String): URL {
        val url = try { URL(u) } catch (e: Exception) { throw IllegalArgumentException("Not a valid web address") }
        require(url.protocol == "http" || url.protocol == "https") { "Only http and https addresses can be opened" }
        require(url.userInfo == null) { "Addresses with a login in them are not allowed" }
        val host = url.host.removePrefix("[").removeSuffix("]")
        require(host.contains('.') || host.contains(':')) { "Local or single-word host names are not allowed" }
        val addrs = InetAddress.getAllByName(host)
        require(addrs.isNotEmpty() && addrs.none { privateAddress(it) }) { "That address is on a private or local network and is blocked" }
        return url
    }

    data class Hit(val title: String, val url: String, val snippet: String)

    /** Parses DuckDuckGo's HTML results page. */
    fun parse(html: String): List<Hit> {
        val out = ArrayList<Hit>()
        val link = Regex("<a[^>]*class=\"[^\"]*result__a[^\"]*\"[^>]*href=\"([^\"]+)\"[^>]*>([\\s\\S]*?)</a>")
        val snip = Regex("class=\"[^\"]*result__snippet[^\"]*\"[^>]*>([\\s\\S]*?)</(?:a|td|div)>")
        val ms = link.findAll(html).toList()
        for ((idx, m) in ms.withIndex()) {
            if (out.size >= 8) break
            var href = decode(m.groupValues[1])
            Regex("[?&]uddg=([^&]+)").find(href)?.let { href = URLDecoder.decode(it.groupValues[1], "UTF-8") }
            if (href.startsWith("//")) href = "https:$href"
            if (!href.startsWith("http") || href.contains("duckduckgo.com/y.js")) continue
            val end = if (idx + 1 < ms.size) ms[idx + 1].range.first else html.length
            val sn = snip.find(html.substring(m.range.last, end))?.groupValues?.get(1)?.let { strip(it) } ?: ""
            out.add(Hit(strip(m.groupValues[2]), href, sn))
        }
        return out
    }

    private fun open(url: String, method: String = "GET", body: String? = null): HttpURLConnection {
        val h = URL(url).openConnection() as HttpURLConnection
        h.connectTimeout = 12000; h.readTimeout = 20000; h.requestMethod = method; h.instanceFollowRedirects = false; h.setRequestProperty("User-Agent", UA)
        if (body != null) { h.doOutput = true; h.setRequestProperty("Content-Type", "application/x-www-form-urlencoded"); h.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) } }
        return h
    }

    /** Search results as a list. Uses Google Programmable Search when a key and engine ID are given, otherwise DuckDuckGo. */
    fun searchHits(query: String, googleKey: String = "", googleCx: String = ""): List<Hit> {
        val q = query.trim().take(300); require(q.isNotEmpty()) { "Give a search query" }
        if (googleKey.isNotEmpty() && googleCx.isNotEmpty()) {
            val h = open("https://www.googleapis.com/customsearch/v1?key=" + URLEncoder.encode(googleKey, "UTF-8") + "&cx=" + URLEncoder.encode(googleCx, "UTF-8") + "&q=" + URLEncoder.encode(q, "UTF-8") + "&num=8")
            try {
                require(h.responseCode in 200..299) { "Google search answered ${h.responseCode}" }
                val items = org.json.JSONObject(h.inputStream.bufferedReader().use { it.readText() }).optJSONArray("items") ?: return emptyList()
                return (0 until items.length()).map { items.getJSONObject(it) }.map { Hit(it.optString("title"), it.optString("link"), it.optString("snippet")) }
            } finally { h.disconnect() }
        }
        val h = open("https://html.duckduckgo.com/html/", "POST", "q=" + URLEncoder.encode(q, "UTF-8"))
        try { require(h.responseCode in 200..299) { "Search answered ${h.responseCode}" }; return parse(h.inputStream.bufferedReader().use { it.readText() }) } finally { h.disconnect() }
    }

    fun search(query: String): String {
        val q = query.trim().take(300); require(q.isNotEmpty()) { "Give a search query" }
        val h = open("https://html.duckduckgo.com/html/", "POST", "q=" + URLEncoder.encode(q, "UTF-8"))
        try {
            require(h.responseCode in 200..299) { "Search answered ${h.responseCode}" }
            val hits = parse(h.inputStream.bufferedReader().use { it.readText() })
            return if (hits.isEmpty()) "No results." else hits.mapIndexed { i, r -> "${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}" }.joinToString("\n")
        } finally { h.disconnect() }
    }

    fun read(u: String): String {
        var url = checkUrl(u)
        repeat(5) {
            val h = open(url.toString())
            try {
                val code = h.responseCode
                val loc = h.getHeaderField("Location")
                if (code in 300..399 && loc != null) { url = checkUrl(URI(url.toString()).resolve(loc).toString()); return@repeat }
                require(code in 200..299) { "The page answered $code" }
                val type = h.contentType.orEmpty(); require(Regex("text|json|xml", RegexOption.IGNORE_CASE).containsMatchIn(type)) { "Not a text page (${type.ifEmpty { "unknown type" }})" }
                val raw = h.inputStream.bufferedReader().use { it.readText() }.take(MAX_PAGE)
                val text = if (type.contains("html", true)) decode(raw.replace(Regex("<(script|style|noscript|svg|nav|footer|header)[\\s\\S]*?</\\1>", RegexOption.IGNORE_CASE), " ").replace(Regex("</(p|div|li|h\\d|tr|br)>", RegexOption.IGNORE_CASE), "\n").replace(Regex("<[^>]*>"), " ")).replace(Regex("[ \\t]+"), " ").replace(Regex(" ?\\n ?"), "\n").replace(Regex("\\n\\s*\\n+"), "\n").trim() else raw
                return "$url\n\n$text"
            } finally { h.disconnect() }
        }
        throw java.io.IOException("Too many redirects")
    }
}
