package chat.lilith.remote

import android.content.Context
import android.graphics.Bitmap
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.min
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

// A port of her.mjs: same her.json, same frame maths, so she moves like she does on the desktop.
class Her(ctx: Context) {
    private class Theme(val pal: IntArray, val rayDark: Int, val glint: Int, val blush: Int, val ray: Map<String, Pair<Int, Int>>, val eye: Pair<Int, Int>, val eyeMad: Pair<Int, Int>)
    private class Box(val x0: Int, val x1: Int, val y0: Int, val y1: Int) { fun has(x: Int, y: Int) = x in x0..x1 && y in y0..y1 }
    private class Drip(val x: Int, var y: Double, var v: Double)
    private class Twinkle(val i: Int, var age: Int)

    val w: Int
    val h: Int
    private val base: IntArray
    private val themes: Map<String, Theme>
    private val isRay: BooleanArray

    init {
        val d = JSONObject(ctx.assets.open("her.json").bufferedReader().use { it.readText() })
        w = d.getInt("w"); h = d.getInt("h")
        val rows = d.getJSONArray("rows")
        base = IntArray(w * h)
        for (y in 0 until h) { val r = rows.getString(y); for (x in 0 until w) base[y * w + x] = r[x] - '0' }
        val p = d.getJSONArray("palette")
        val pal = IntArray(p.length()) { p.getString(it).substring(1).toInt(16) }
        themes = mapOf(
            "" to Theme(pal, 0x1a0b6e, 0xff4fc0, 0xff5fae,
                mapOf("calm" to (0x9a005e to 0xff4fc0), "worried" to (0x8a0018 to 0xff2a3c), "sleepy" to (0x3a1470 to 0x6a2aa0)),
                0xe0058f to 0xffb3e6, 0xd0002a to 0xff4040),
            "lavender" to Theme(intArrayOf(0x111122, 0xaa88ff, 0xeeddee, 0xbb99ff, 0x221155, 0x553399), 0x221155, 0xbb88ff, 0xcc88ee,
                mapOf("calm" to (0x553399 to 0xbb88ff), "worried" to (0x8a0018 to 0xff2a3c), "sleepy" to (0x221155 to 0x553399)),
                0x6644aa to 0xddccff, 0xd0002a to 0xff4040),
        )
        isRay = BooleanArray(w * h)
        val q = ArrayDeque<Int>()
        fun bg(i: Int) = base[i] == NAVY || base[i] == PINK
        fun seed(i: Int) { if (bg(i) && !isRay[i]) { isRay[i] = true; q.add(i) } }
        for (x in 0 until w) { seed(x); seed((h - 1) * w + x) }
        for (y in 0 until h) { seed(y * w); seed(y * w + w - 1) }
        while (q.isNotEmpty()) {
            val i = q.removeLast(); val x = i % w; val y = i / w
            for ((dx, dy) in DIRS) {
                val nx = x + dx; val ny = y + dy
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
                seed(ny * w + nx)
            }
        }
    }

    private var drips = mutableListOf<Drip>()
    private var twinkles = mutableListOf<Twinkle>()
    private var glitchLeft = 0
    private var glitchRows = HashMap<Int, Int>()
    private var nextGlitch = 120

    fun glitch(frames: Int = 5) { glitchLeft = max(glitchLeft, frames) }

    fun tick(t: Int, mood: String) {
        val sad = mood == "worried"
        if (Random.nextDouble() < if (sad) 0.06 else 0.008) {
            val tr = TEARS.random()
            drips += Drip(tr.first, tr.second.toDouble(), 0.25 + Random.nextDouble() * 0.2)
        }
        for (d in drips) { d.y += d.v; d.v = min(1.2, d.v * 1.07) }
        drips.removeAll { it.y >= 70 }

        val rate = if (mood == "happy" || mood == "patted") 0.6 else if (mood == "sleepy") 0.0 else 0.12
        if (Random.nextDouble() < rate) {
            for (n in 0 until 40) {
                val i = Random.nextInt(w * (h * 0.6).roundToInt())
                if (isRay[i]) { twinkles += Twinkle(i, 0); break }
            }
        }
        for (s in twinkles) s.age++
        twinkles.removeAll { it.age >= 6 }

        if (mood == "worried" && Random.nextDouble() < 0.08) glitch(2 + Random.nextInt(3))
        if (t >= nextGlitch) { if (mood != "sleepy") glitch(3 + Random.nextInt(3)); nextGlitch = t + 170 + Random.nextInt(280) }
        glitchRows = HashMap()
        if (glitchLeft > 0) {
            glitchLeft--
            repeat(2 + Random.nextInt(4)) {
                val y = Random.nextInt(h); val hh = 1 + Random.nextInt(5); val dx = (if (Random.nextBoolean()) 1 else -1) * (1 + Random.nextInt(4))
                for (k in 0 until hh) glitchRows[y + k] = dx
            }
        }
    }

    /** eyes: open|half|closed|squint, mouth: rest|closed|open|wide, theme: "" or "lavender" */
    fun frame(t: Int, eyes: String, mouth: String, mood: String, theme: String, into: Bitmap) {
        val th = themes[theme] ?: themes.getValue("")
        val pal = th.pal
        val px = base.copyOf()
        fun at(x: Int, y: Int) = y * w + x

        for (b in EYES) for (y in b.y0..b.y1) for (x in b.x0..b.x1) {
            val i = at(x, y)
            if (px[i] != PINK) continue
            when {
                eyes == "closed" -> px[i] = PALE
                eyes == "squint" -> px[i] = if (y == b.y0 + 1) NAVY else PALE
                eyes == "half" && y <= b.y0 + 2 -> px[i] = VIOLET
            }
        }
        if (mouth == "closed") {
            for (y in MOUTH.y0..37) for (x in MOUTH.x0..MOUTH.x1) if (px[at(x, y)] == NAVY) px[at(x, y)] = VIOLET
            for (x in 31..34) px[at(x, 36)] = NAVY
        } else if (mouth == "wide") {
            for (x in 30..34) px[at(x, 38)] = NAVY
            for (x in 31..33) px[at(x, 39)] = NAVY
            px[at(31, 38)] = PINK; px[at(32, 38)] = PINK
        }

        val (pinkLo, pinkHi) = th.ray.getValue(if (mood == "worried" || mood == "sleepy") mood else "calm")
        val speed = when (mood) { "happy", "patted" -> 0.9; "worried" -> 1.2; "sleepy" -> 0.12; else -> 0.35 }
        val eyeGlow = (sin(t / (if (mood == "worried") 2.0 else 5.0)) + 1) / 2
        val eyeColor = if (mood == "worried") mix(th.eyeMad.first, th.eyeMad.second, eyeGlow) else mix(th.eye.first, th.eye.second, eyeGlow * 0.7)
        val sheenY = (t * 0.9) % (h + 40) - 20
        val out = IntArray(w * h)
        for (y in 0 until h) for (x in 0 until w) {
            val i = at(x, y); val p = px[i]
            var c = pal[p]
            if (isRay[i]) {
                val r = hypot((x - HEAD_X).toDouble(), (y - HEAD_Y) * 0.9)
                val wave = (sin(t * speed - r * 0.32) + 1) / 2
                c = if (p == PINK) mix(pinkLo, pinkHi, 0.35 + wave * 0.65) else mix(pal[NAVY], th.rayDark, wave * 0.5)
                if (mood == "sleepy" && p == PINK) c = mix(c, pal[NAVY], 0.4)
            } else if (p == PINK && EYES.any { it.has(x, y) }) c = eyeColor
            else if ((p == SKY || p == PALE) && !onFace(x, y)) {
                val k = 1 - abs(y - sheenY - (x - 32) * 0.15) / 3
                if (k > 0) c = mix(c, 0xffffff, k * if (p == SKY) 0.45 else 0.3)
            }
            out[i] = c
        }
        if (mood == "patted") for ((cx, cy) in CHEEKS) for (dy in 0..1) for (dx in -1..1) {
            val i = at(cx + dx, cy + dy)
            if (px[i] == PALE) out[i] = mix(out[i], th.blush, 0.5 - abs(dx) * 0.15)
        }
        for (d in drips) {
            val y = floor(d.y).toInt()
            for (k in 0 until 3) {
                val yy = y - k
                if (yy < 0 || yy >= h) continue
                val i = at(d.x, yy)
                out[i] = if (k == 0) mix(pal[NAVY], th.glint, 0.35) else mix(out[i], pal[NAVY], 0.6 - k * 0.2)
            }
        }
        for (s in twinkles) out[s.i] = mix(out[s.i], 0xffffff, 1 - abs(s.age - 2) / 3.0)
        for ((y, dx) in glitchRows) {
            if (y >= h) continue
            val row = out.copyOfRange(y * w, (y + 1) * w)
            for (x in 0 until w) {
                var c = row[(x - dx + w) % w]
                if (Random.nextBoolean()) c = ((c and 0xff) shl 16) or (c and 0x00ff00) or ((c shr 16) and 0xff)
                out[y * w + x] = c
            }
        }
        for (i in out.indices) out[i] = out[i] or (0xff shl 24)
        into.setPixels(out, 0, w, 0, 0, w, h)
    }

    companion object {
        const val NAVY = 0; const val PINK = 1; const val PALE = 2; const val SKY = 3; const val VIOLET = 5
        private const val HEAD_X = 32; private const val HEAD_Y = 24
        private val DIRS = listOf(1 to 0, -1 to 0, 0 to 1, 0 to -1)
        private val EYES = listOf(Box(19, 28, 24, 28), Box(36, 46, 25, 29))
        private val MOUTH = Box(28, 37, 35, 41)
        private val TEARS = listOf(23 to 28, 42 to 30)
        private val CHEEKS = listOf(27 to 32, 39 to 32)
        private fun onFace(x: Int, y: Int): Boolean { val a = (x - 32) / 14.0; val b = (y - 30) / 15.0; return a * a + b * b < 1 }
        fun mix(a: Int, b: Int, k0: Double): Int {
            val k = k0.coerceIn(0.0, 1.0)
            fun ch(s: Int) = (((a shr s) and 255) * (1 - k) + ((b shr s) and 255) * k).roundToInt()
            return (ch(16) shl 16) or (ch(8) shl 8) or ch(0)
        }
    }
}
