package com.chase.companion

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The user's voiceprint, ported from desktop/shared/voiceprint.js so both apps compute the same numbers (12 averaged MFCCs plus pitch, no audio kept).
 * It tells the user's voice from other people and TV most of the time; it is classical signal processing, not a neural speaker model.
 */
internal object VoicePrint {
    const val RATE = 16000
    private const val FRAME = 400; private const val HOP = 160; private const val NFFT = 512; private const val NMEL = 24; private const val NCEP = 12

    class Print(val c: DoubleArray, val sd: DoubleArray, val p: Double, val ps: Double, val n: Int) {
        fun toJson(): JSONObject = JSONObject().put("v", 1).put("c", JSONArray(c.toList())).put("sd", JSONArray(sd.toList())).put("p", p).put("ps", ps).put("n", n)
    }
    fun fromJson(j: JSONObject): Print? = try {
        if (j.optInt("v") != 1) null else {
            val c = j.getJSONArray("c"); val sd = j.getJSONArray("sd")
            if (c.length() != NCEP || sd.length() != NCEP) null else Print(DoubleArray(NCEP) { c.getDouble(it) }, DoubleArray(NCEP) { sd.getDouble(it) }, j.getDouble("p"), j.getDouble("ps"), j.optInt("n"))
        }
    } catch (e: Exception) { null }

    fun resample(x: FloatArray, from: Int): FloatArray {
        if (from == RATE) return x
        val r = from.toDouble() / RATE; val n = floor(x.size / r).toInt(); val out = FloatArray(n)
        for (i in 0 until n) { val a = floor(i * r).toInt(); val b = max(a + 1, floor((i + 1) * r).toInt()); var s = 0.0; var j = a; while (j < b && j < x.size) { s += x[j]; j++ }; out[i] = (s / (b - a)).toFloat() }
        return out
    }
    private fun fft(re: DoubleArray, im: DoubleArray) {
        val n = re.size; var j = 0
        for (i in 1 until n) { var bit = n shr 1; while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }; j = j xor bit
            if (i < j) { val tr = re[i]; re[i] = re[j]; re[j] = tr; val ti = im[i]; im[i] = im[j]; im[j] = ti } }
        var len = 2
        while (len <= n) {
            val ang = -2 * PI / len; val wr = cos(ang); val wi = sin(ang)
            var i = 0
            while (i < n) { var cr = 1.0; var ci = 0.0
                for (k in 0 until len / 2) { val a = i + k; val b = i + k + len / 2; val tr = re[b] * cr - im[b] * ci; val ti = re[b] * ci + im[b] * cr
                    re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; val t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t }
                i += len }
            len = len shl 1
        }
    }
    private fun mel(f: Double) = 2595 * log10(1 + f / 700); private fun imel(m: Double) = 700 * (10.0.pow(m / 2595) - 1)
    private val bank: Array<DoubleArray> = run {
        val lo = mel(80.0); val hi = mel(4000.0)
        val pts = IntArray(NMEL + 2) { floor((NFFT + 1) * imel(lo + (hi - lo) * it / (NMEL + 1)) / RATE).toInt() }
        Array(NMEL) { m -> val w = DoubleArray(NFFT / 2 + 1)
            for (k in pts[m] until pts[m + 1]) w[k] = (k - pts[m]).toDouble() / max(1, pts[m + 1] - pts[m])
            for (k in pts[m + 1] until pts[m + 2]) w[k] = (pts[m + 2] - k).toDouble() / max(1, pts[m + 2] - pts[m + 1]); w }
    }
    private val ham = DoubleArray(FRAME) { 0.54 - 0.46 * cos(2 * PI * it / (FRAME - 1)) }
    private val dct = Array(NCEP) { c -> DoubleArray(NMEL) { m -> cos(PI * (c + 1) * (m + 0.5) / NMEL) } }

    private fun pitch(x: FloatArray, s: Int): Double {
        val lo = RATE / 400; val hi = RATE / 70; var e = 0.0; for (i in 0 until FRAME) e += x[s + i].toDouble() * x[s + i]
        if (e < 1e-9) return 0.0
        var best = 0.0; var bi = 0
        for (l in lo..hi) { var sum = 0.0; var i = 0; while (i + l < FRAME) { sum += x[s + i].toDouble() * x[s + i + l]; i++ }; if (sum > best) { best = sum; bi = l } }
        return if (best / e > 0.45) RATE.toDouble() / bi else 0.0
    }
    private class Feat(val ceps: List<DoubleArray>, val f0: List<Double>)
    private fun features(pcm: FloatArray, rate: Int): Feat {
        val x = resample(pcm, rate); val starts = ArrayList<Int>(); val en = ArrayList<Double>()
        var s = 0
        while (s + FRAME <= x.size) { var e = 0.0; for (i in 0 until FRAME) e += x[s + i].toDouble() * x[s + i]; starts.add(s); en.add(e / FRAME); s += HOP }
        if (starts.isEmpty()) return Feat(emptyList(), emptyList())
        val thr = en.sorted()[floor(en.size * 0.9).toInt()] * 0.15 + 1e-8
        val ceps = ArrayList<DoubleArray>(); val f0 = ArrayList<Double>(); val re = DoubleArray(NFFT); val im = DoubleArray(NFFT)
        for ((idx, st) in starts.withIndex()) {
            if (en[idx] < thr) continue
            val p = pitch(x, st); if (p == 0.0) continue
            re.fill(0.0); im.fill(0.0)
            for (j in 0 until FRAME) re[j] = (x[st + j] - (if (j > 0) x[st + j - 1] * 0.97 else 0.0)) * ham[j]
            fft(re, im)
            val pw = DoubleArray(NFFT / 2 + 1) { re[it] * re[it] + im[it] * im[it] }
            val lm = DoubleArray(NMEL) { m -> var a = 0.0; val w = bank[m]; for (k in w.indices) a += w[k] * pw[k]; ln(a + 1e-10) }
            ceps.add(DoubleArray(NCEP) { c -> var a = 0.0; for (m in 0 until NMEL) a += dct[c][m] * lm[m]; a / NMEL }); f0.add(p)
        }
        return Feat(ceps, f0)
    }
    private class Sum(val c: DoubleArray, val p: Double)
    private fun summary(pcm: FloatArray, rate: Int, minFrames: Int = 40): Sum? {
        val f = features(pcm, rate); if (f.ceps.size < minFrames) return null
        return Sum(DoubleArray(NCEP) { k -> f.ceps.sumOf { it[k] } / f.ceps.size }, f.f0.sumOf { ln(it) / ln(2.0) } / f.f0.size)
    }
    /** Builds a voiceprint from several 2-3 second stretches of the user's speech; null when there is too little clear speech. */
    fun enroll(segments: List<FloatArray>, rate: Int = RATE): Print? {
        val sums = segments.mapNotNull { summary(it, rate) }; if (sums.size < 4) return null
        val c = DoubleArray(NCEP) { k -> sums.sumOf { it.c[k] } / sums.size }; val p = sums.sumOf { it.p } / sums.size
        val sd = DoubleArray(NCEP) { k -> max(0.35, sqrt(sums.sumOf { (it.c[k] - c[k]).pow(2) } / sums.size)) }
        val ps = max(0.05, sqrt(sums.sumOf { (it.p - p).pow(2) } / sums.size))
        return Print(c, sd, p, ps, sums.size)
    }
    /** Smaller is more alike; about 1 or less is the same voice. */
    fun distance(vp: Print, pcm: FloatArray, rate: Int = RATE): Double {
        val s = summary(pcm, rate, 25) ?: return Double.POSITIVE_INFINITY
        val cd = sqrt((0 until NCEP).sumOf { ((s.c[it] - vp.c[it]) / (vp.sd[it] * 1.5)).pow(2) } / NCEP)
        val pd = abs(s.p - vp.p) / (max(vp.ps, 0.08) * 2.5)
        return sqrt((cd * cd * 2 + pd * pd) / 3)
    }
}
