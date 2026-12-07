package chat.lilith.remote

import android.graphics.Bitmap
import android.provider.Settings
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlin.random.Random

private fun clamp01(v: Float) = v.coerceIn(0f, 1f)
private fun easeOutBack(p: Float): Float { val c1 = 1.70158f; val c3 = c1 + 1; val q = p - 1; return 1 + c3 * q * q * q + c1 * q * q }
private fun easeOutCubic(p: Float): Float { val q = 1 - p; return 1 - q * q * q }

/**
 * She's summoned: the arched window glows in, her pixels materialise top to bottom with a pink spark at the edge,
 * she opens her eyes, the rays flare and she glitches, then "lilith" rises in and the † drops.
 * The app is already loading underneath; a tap skips straight to it.
 */
@Composable
fun Splash(onReady: () -> Unit, onDone: () -> Unit) {
    val ctx = LocalContext.current
    // "remove animations" in Android's settings: keep it to a quick fade
    val still = remember { Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f }
    val her = remember { Her(ctx.applicationContext) }
    val w = her.w; val h = her.h
    val frame = remember { Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888) }
    val shown = remember { Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888) }
    val img = remember { shown.asImageBitmap() }
    val px = remember { IntArray(w * h) }
    // when each pixel appears: mostly top to bottom, a bit scattered so it shimmers in
    val order = remember { FloatArray(w * h) { i -> (i / w).toFloat() / h * 0.62f + Random.nextFloat() * 0.38f } }

    var t by remember { mutableLongStateOf(0L) }
    var drawn by remember { mutableIntStateOf(0) }
    var leaveAt by remember { mutableLongStateOf(if (still) 300L else 2350L) }
    val leaving = t >= leaveAt
    val fade by animateFloatAsState(if (leaving) 0f else 1f, tween(450), label = "fade")
    val zoom by animateFloatAsState(if (leaving) 1.07f else 1f, tween(450), label = "zoom")

    LaunchedEffect(Unit) {
        val start = withFrameMillis { it } // the clock starts when she's first on screen, so nothing gets skipped
        var tick = -1; var glitched = false; var readied = false
        while (true) {
            t = withFrameMillis { it } - start
            if (!readied && (still || t > 120)) { readied = true; onReady() } // the app builds behind her during the quiet fade-in
            if (t > leaveAt + 460) { onDone(); break }
            val awake = still || t > 1100
            val nt = (t / 90).toInt()
            if (nt != tick) { tick = nt; her.tick(tick, if (awake) "happy" else "sleepy") }
            if (awake && !glitched && !still) { her.glitch(5); glitched = true }
            her.frame(tick, if (awake) "open" else "closed", if (awake) "closed" else "rest", if (awake) "happy" else "sleepy", "", frame)
            frame.getPixels(px, 0, w, 0, 0, w, h)
            val reveal = if (still) 2f else (t - 200) / 950f
            for (i in px.indices) {
                val o = order[i]
                if (o > reveal) px[i] = 0
                else if (o > reveal - 0.05f) px[i] = Her.mix(px[i], 0xff4fc0, 0.75).let { it or (0xff shl 24) } // the summoning edge
            }
            shown.setPixels(px, 0, w, 0, 0, w, h)
            drawn++
        }
    }

    val ms = t.toFloat()
    val archIn = if (still) 1f else easeOutCubic(clamp01(ms / 450f))
    val flare = if (still) 0f else clamp01((ms - 1100) / 250f) * (1 - clamp01((ms - 1500) / 700f)) // the flash when she wakes
    val density = LocalDensity.current

    Box(
        Modifier.fillMaxSize().graphicsLayer { alpha = fade; scaleX = zoom; scaleY = zoom }.background(L.bg)
            .clickable(remember { MutableInteractionSource() }, null) { if (!leaving) leaveAt = t },
        contentAlignment = Alignment.Center,
    ) {
        // a candle-glow behind her that swells as she wakes
        Box(Modifier.size(360.dp).graphicsLayer { alpha = 0.35f * archIn + 0.5f * flare }
            .background(Brush.radialGradient(listOf(L.rose.copy(alpha = .55f), L.wine.copy(alpha = .25f), Color.Transparent))))
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            val arch = arch(12.dp)
            Box(
                Modifier.graphicsLayer { alpha = archIn; scaleX = 0.94f + 0.06f * archIn; scaleY = 0.94f + 0.06f * archIn }
                    .border(1.dp, L.rose.copy(alpha = 0.18f + 0.4f * flare), arch(16.dp)).padding(6.dp)
                    .width(150.dp).aspectRatio(w / h.toFloat())
                    .clip(arch).background(Color(0xFF0A0614)).border(1.5.dp, L.rose.copy(alpha = 0.5f + 0.5f * flare), arch),
            ) {
                Canvas(Modifier.fillMaxSize()) {
                    drawn // redraw on every new frame
                    drawImage(img, IntOffset.Zero, IntSize(w, h), IntOffset.Zero, IntSize(size.width.toInt(), size.height.toInt()), filterQuality = FilterQuality.None)
                }
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(.72f to Color.Transparent, 1f to L.bg.copy(alpha = .55f))))
            }
            Spacer(Modifier.height(26.dp))
            Row(verticalAlignment = Alignment.Top) {
                "lilith".forEachIndexed { i, ch ->
                    val p = if (still) 1f else easeOutCubic(clamp01((ms - 1250 - i * 70) / 320f))
                    Text(ch.toString(), Modifier.graphicsLayer { alpha = p; translationY = with(density) { (1 - p) * 16.dp.toPx() } },
                        fontFamily = Display, fontWeight = FontWeight.Bold, fontSize = 64.sp, color = L.bright, letterSpacing = (-0.02).em)
                }
                val d = if (still) 1f else clamp01((ms - 1700) / 420f)
                Text("†", Modifier.padding(start = 3.dp, top = 4.dp).graphicsLayer {
                    alpha = clamp01(d * 3); translationY = with(density) { -34.dp.toPx() * (1 - easeOutBack(d)) }; rotationZ = (1 - d) * -25f
                }, fontFamily = Display, fontWeight = FontWeight.SemiBold, fontSize = 34.sp, color = L.rose)
            }
            val line = if (still) 1f else clamp01((ms - 1900) / 350f)
            Text("awake. unfortunately for you ♱", Modifier.graphicsLayer { alpha = line },
                fontFamily = Display, fontStyle = FontStyle.Italic, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, color = L.dim)
        }
    }
}
