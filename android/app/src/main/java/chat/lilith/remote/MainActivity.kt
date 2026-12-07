package chat.lilith.remote

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.os.Bundle
import android.text.method.LinkMovementMethod
import android.util.TypedValue
import android.widget.TextView
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.core.content.FileProvider
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.io.File
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.CornerSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.res.ResourcesCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import kotlin.random.Random

// the desktop app's palette (desktop/public/style.css), candlelit, not neon
object L {
    val bg = Color(0xFF09070C); val panel = Color(0xFF0F0B14); val bubble = Color(0xFF171120); val raise = Color(0xFF1F1829)
    val line = Color(0xFF241C2E); val faint = Color(0xFF33283F)
    val bone = Color(0xFFE9E1EE); val bright = Color(0xFFFFF7FA); val dim = Color(0xFFB0A3BC); val mute = Color(0xFF9A8CA9)
    val rose = Color(0xFFE8336F); val wine = Color(0xFF6E1233); val blood = Color(0xFFFF3D63)
    val lilac = Color(0xFFB49CF0); val gold = Color(0xFFD4B06F); val teal = Color(0xFF7FD6E8)
    val code = Color(0xFFC8B6FF); val codeBg = Color(0xFF110B16)
}

val Display = FontFamily(
    Font(R.font.cormorant_600_italic, FontWeight.SemiBold, FontStyle.Italic),
    Font(R.font.cormorant_700, FontWeight.Bold),
)

/** the accent she wears */
val LocalAccent = staticCompositionLocalOf { L.rose }
fun Color.over(base: Color, k: Float) = copy(alpha = k).compositeOver(base)

private fun scheme(accent: Color, ink: Color) = darkColorScheme(
    primary = accent, onPrimary = ink,
    primaryContainer = L.raise, onPrimaryContainer = L.bright,
    secondaryContainer = accent.over(L.raise, .14f), onSecondaryContainer = L.bright,
    background = L.bg, onBackground = L.bone,
    surface = L.panel, onSurface = L.bone, onSurfaceVariant = L.dim,
    surfaceContainerLowest = L.bg, surfaceContainerLow = L.panel, surfaceContainer = L.panel,
    surfaceContainerHigh = L.raise, surfaceContainerHighest = L.raise,
    outline = L.faint, outlineVariant = L.line,
    error = L.blood, errorContainer = L.wine, onErrorContainer = L.bright,
    inverseSurface = L.raise, inverseOnSurface = L.bright,
)

class MainActivity : ComponentActivity() {
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        Incoming.handle(this, intent)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(android.graphics.Color.TRANSPARENT), SystemBarStyle.dark(android.graphics.Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null) Incoming.handle(this, intent)
        setContent {
            val vm: LilithModel = viewModel()
            val accent = L.rose
            val ink = Color(0xFF1A0610)
            val ctx = LocalContext.current
            val her = remember { HerState(Her(ctx.applicationContext), vm) }
            LaunchedEffect(Unit) { while (true) { her.tick(); delay(90) } }
            CompositionLocalProvider(LocalAccent provides accent) {
                MaterialTheme(colorScheme = scheme(accent, ink)) {
                    var setup by remember { mutableStateOf(!vm.paired) }
                    var opening by rememberSaveable { mutableStateOf(true) } // once per launch, not on rotation
                    // the opening draws first; the screens (and the web view, which is slow to make) are built behind it a beat later
                    var ready by rememberSaveable { mutableStateOf(false) }
                    // a pairing link from the desktop's QR code, scanned with the phone's own camera
                    LaunchedEffect(Incoming.link) {
                        val u = Incoming.link ?: return@LaunchedEffect
                        Incoming.link = null
                        setup = true
                        vm.pairLink(u) { if (it) setup = false }
                    }
                    LaunchedEffect(Incoming.note) { Incoming.note?.let { Toast.makeText(ctx, it, Toast.LENGTH_LONG).show(); Incoming.note = null } }
                    Box(Modifier.fillMaxSize()) {
                        if (ready) { if (setup) PairScreen(vm, her, canCancel = vm.paired) { setup = false } else WebScreen(vm) { setup = true } }
                        if (opening) Splash(onReady = { ready = true }) { opening = false; ready = true }
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- her, ticking like the desktop's herTick()
class HerState(val her: Her, private val vm: LilithModel) {
    val bmp: Bitmap = Bitmap.createBitmap(her.w, her.h, Bitmap.Config.ARGB_8888)
    var frame by mutableIntStateOf(0)
        private set
    var shown by mutableIntStateOf(0)
        private set
    private var t = 0
    private var blink = 0
    private var said = ""

    fun tick() {
        t++
        val now = System.currentTimeMillis()
        if (now > vm.moodUntil) vm.mood = if (now - vm.lastAct > 180_000) "sleepy" else "calm"
        if (blink > 0) blink-- else if (Random.nextDouble() < 0.02) blink = 3
        val mood = vm.mood
        her.tick(t, mood)
        var eyes = "open"; var mouth = "rest"
        if (mood == "happy") mouth = "closed"
        if (mood == "patted") { eyes = "squint"; mouth = "closed" }
        if (mood == "sleepy") { eyes = "closed"; mouth = "closed" }
        if (blink > 0 && eyes != "squint") eyes = if (blink == 2) "half" else "closed"
        if (vm.connecting) mouth = listOf("open", "wide", "closed", "open")[(t / 2) % 4]
        her.frame(t, eyes, mouth, mood, "", bmp)
        if (vm.speech != said) { said = vm.speech; shown = 0 }
        if (shown < said.length) shown = minOf(said.length, shown + 2)
        if (!vm.connecting && mood != "sleepy" && now - vm.lastAct > 90_000 && Random.nextDouble() < 0.002) vm.say("idle")
        frame++
    }

    fun pat() { vm.setMood("patted", 2500); vm.say("pat"); vm.lastAct = System.currentTimeMillis() }
    fun wake() { vm.lastAct = System.currentTimeMillis(); if (vm.mood == "sleepy") { vm.mood = "calm"; vm.say("wake") } }
}

/** her, drawn pixel-sharp. head = just her face, for small spots */
@Composable
fun HerPicture(her: HerState, modifier: Modifier, head: Boolean = false) {
    val img = remember { her.bmp.asImageBitmap() }
    Canvas(modifier.clickable(remember { MutableInteractionSource() }, null) { her.pat() }) {
        her.frame
        val (src, srcSize) = if (head) IntOffset(10, 8) to IntSize(44, 44) else IntOffset.Zero to IntSize(her.her.w, her.her.h)
        drawImage(img, src, srcSize, IntOffset.Zero, IntSize(size.width.toInt(), size.height.toInt()), filterQuality = FilterQuality.None)
    }
}

fun arch(bottom: Dp) = RoundedCornerShape(CornerSize(50), CornerSize(50), CornerSize(bottom), CornerSize(bottom))

/** the gothic arched window she lives in */
@Composable
fun Altar(her: HerState, width: Dp) {
    val accent = LocalAccent.current
    val shape = arch(10.dp)
    Box(
        Modifier.border(1.dp, accent.over(L.bg, .18f), arch(14.dp)).padding(5.dp)
            .width(width).aspectRatio(her.her.w / her.her.h.toFloat())
            .clip(shape).border(1.dp, accent.copy(alpha = .45f).compositeOver(L.faint), shape),
    ) {
        HerPicture(her, Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(.7f to Color.Transparent, 1f to L.bg.copy(alpha = .6f))))
    }
}

@Composable
fun Speech(her: HerState, vm: LilithModel, modifier: Modifier = Modifier) {
    Surface(modifier, color = L.bubble, shape = RoundedCornerShape(14.dp), border = androidx.compose.foundation.BorderStroke(1.dp, L.line)) {
        Text(vm.speech.take(her.shown), Modifier.padding(horizontal = 13.dp, vertical = 10.dp).defaultMinSize(minHeight = 22.dp),
            fontFamily = Display, fontStyle = FontStyle.Italic, fontWeight = FontWeight.SemiBold, fontSize = 17.sp, lineHeight = 21.sp, color = L.bone)
    }
}

@Composable
fun Wordmark(size: Int) {
    val accent = LocalAccent.current
    Text(buildAnnotatedString {
        append("lilith")
        withStyle(SpanStyle(color = accent, fontWeight = FontWeight.SemiBold, fontSize = (size * .55f).sp, baselineShift = BaselineShift(.55f))) { append("†") }
    }, fontFamily = Display, fontWeight = FontWeight.Bold, fontSize = size.sp, lineHeight = (size * .95f).sp, color = L.bright, letterSpacing = (-0.03).em)
}

@Composable
fun Label(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, fontFamily = Display, fontStyle = FontStyle.Italic, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, color = L.mute)

@Composable
fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = LocalAccent.current.copy(alpha = .55f).compositeOver(L.faint), unfocusedBorderColor = L.faint,
    focusedContainerColor = L.bubble, unfocusedContainerColor = L.bubble,
    focusedLabelColor = LocalAccent.current, unfocusedLabelColor = L.mute, cursorColor = LocalAccent.current,
    focusedTextColor = L.bright, unfocusedTextColor = L.bone, focusedPlaceholderColor = L.mute, unfocusedPlaceholderColor = L.mute,
)

// ---------------------------------------------------------------- pairing
@Composable
fun PairScreen(vm: LilithModel, her: HerState, canCancel: Boolean, done: () -> Unit) {
    var addr by remember { mutableStateOf(vm.address) }
    var tok by remember { mutableStateOf(vm.token) }
    if (canCancel) BackHandler { done() }
    Surface(Modifier.fillMaxSize(), color = L.bg) {
        Column(
            Modifier.fillMaxSize().systemBarsPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Altar(her, 104.dp)
            Spacer(Modifier.height(14.dp))
            Speech(her, vm, Modifier.widthIn(max = 280.dp))
            Spacer(Modifier.height(18.dp))
            Wordmark(64)
            Text("chat with lilith on your PC", color = L.dim, fontSize = 15.sp)
            Spacer(Modifier.height(26.dp))
            val scan = rememberLauncherForActivityResult(ScanContract()) { r ->
                val code = r.contents ?: return@rememberLauncherForActivityResult
                if (!vm.pairLink(Uri.parse(code)) { if (it) done() }) vm.status = "that's not lilith's pairing code. use the one in lilith's settings on your PC"
            }
            Button(
                onClick = {
                    scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("point at the QR code in lilith's settings on your PC")
                        .setBeepEnabled(false).setOrientationLocked(false))
                },
                enabled = !vm.connecting, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth().height(52.dp),
                colors = ButtonDefaults.buttonColors(disabledContainerColor = L.raise, disabledContentColor = L.mute),
            ) {
                Icon(Icons.Default.QrCodeScanner, null, Modifier.size(20.dp)); Spacer(Modifier.width(10.dp))
                Text(if (vm.connecting) "connecting…" else "Scan QR code", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
            }
            Spacer(Modifier.height(10.dp))
            Text("On your PC: lilith → settings → your phone. Switch it on and scan the code.", fontSize = 13.sp, color = L.mute, textAlign = TextAlign.Center)
            vm.status?.let { Spacer(Modifier.height(12.dp)); Text(it, color = L.blood, fontSize = 14.sp, textAlign = TextAlign.Center) }
            Spacer(Modifier.height(14.dp))
            var typing by remember { mutableStateOf(false) }
            TextButton(onClick = { typing = !typing }) { Text(if (typing) "hide" else "or type the address and token", color = L.dim) }
            if (typing) {
                OutlinedTextField(
                    addr, { addr = it }, Modifier.fillMaxWidth(), singleLine = true, shape = RoundedCornerShape(12.dp), colors = fieldColors(),
                    label = { Text("PC address") }, placeholder = { Text("100.x.y.z:7478") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
                )
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    tok, { tok = it }, Modifier.fillMaxWidth(), singleLine = true, shape = RoundedCornerShape(12.dp), colors = fieldColors(),
                    label = { Text("Token") }, placeholder = { Text("abcd-efgh-…") },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                )
                Spacer(Modifier.height(14.dp))
                Button(
                    onClick = { vm.pair(listOf(addr), tok) { if (it) done() } }, enabled = !vm.connecting && addr.isNotBlank() && tok.isNotBlank(),
                    shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth().height(48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = L.raise, contentColor = L.bright, disabledContainerColor = L.raise, disabledContentColor = L.mute),
                ) { Text("Connect", fontWeight = FontWeight.SemiBold) }
            }
            if (canCancel) TextButton(onClick = done) { Text("Cancel", color = L.dim) }
        }
    }
}

// ---------------------------------------------------------------- lilith herself, from the PC
/** the desktop app's own page, served by the PC through the remote port: every feature, always in step with the PC */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebScreen(vm: LilithModel, openSetup: () -> Unit) {
    val ctx = LocalContext.current
    val activity = ctx as ComponentActivity
    val base = remember(vm.address) { Api(vm.address, vm.token).base }
    var failed by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    val picker = remember { FilePicker(activity) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { picker.done(it.resultCode, it.data) }
    val bridge = remember { Bridge(activity, openSetup) }
    DisposableEffect(Unit) { onDispose { bridge.close() } }

    // the page draws behind the status bar and the gesture bar; it's told how tall they are so it can pad itself clear
    val density = LocalDensity.current
    val top = WindowInsets.statusBars.getTop(density) / density.density
    val keyboard = WindowInsets.ime.getBottom(density) > 0
    val bottom = if (keyboard) 0f else WindowInsets.navigationBars.getBottom(density) / density.density
    val insetsJs = "document.documentElement.style.setProperty('--sat','${top}px');document.documentElement.style.setProperty('--sab','${bottom}px')"
    val latestInsets = rememberUpdatedState(insetsJs)
    val web = remember {
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setCookie(base, "lilith_token=${Uri.encode(vm.token)}; path=/")
            flush()
        }
        WebView(activity).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT) // wrap_content gives the page a tiny viewport
            setBackgroundColor(L.bg.toArgb())
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.setSupportMultipleWindows(true)
            settings.javaScriptCanOpenWindowsAutomatically = true
            settings.allowFileAccess = false
            addJavascriptInterface(bridge, "LilithAndroid")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                    if (req.url.toString().startsWith(base)) return false
                    openOutside(activity, req.url); return true
                }
                override fun onPageFinished(view: WebView, url: String) { loading = false; view.evaluateJavascript(latestInsets.value, null) }
                override fun onReceivedError(view: WebView, req: WebResourceRequest, err: WebResourceError) {
                    if (req.isForMainFrame) failed = "can't reach lilith on the PC (${err.description})"
                }
                override fun onReceivedHttpError(view: WebView, req: WebResourceRequest, res: WebResourceResponse) {
                    if (req.isForMainFrame) failed = if (res.statusCode == 401) "wrong token: check it in Connection" else "the PC answered ${res.statusCode}"
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(view: WebView, cb: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                    pick.launch(picker.start(cb, params)); return true
                }
                // window.open: links leave for the browser
                override fun onCreateWindow(view: WebView, dialog: Boolean, gesture: Boolean, msg: android.os.Message): Boolean {
                    val catcher = WebView(activity).apply {
                        webViewClient = object : WebViewClient() {
                            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean { openOutside(activity, r.url); v.destroy(); return true }
                        }
                    }
                    (msg.obj as WebView.WebViewTransport).webView = catcher
                    msg.sendToTarget(); return true
                }
            }
            loadUrl("$base/")
        }
    }
    DisposableEffect(Unit) { onDispose { web.destroy() } }
    // something shared from another app while lilith is open: the page takes it into a new chat
    LaunchedEffect(Incoming.shares, loading) { if (Incoming.shares > 0 && !loading) web.evaluateJavascript("window.lilithTakeShared && window.lilithTakeShared()", null) }
    BackHandler {
        web.evaluateJavascript("window.lilithBack ? window.lilithBack() : false") { closed -> if (closed != "true") activity.moveTaskToBack(true) }
    }

    LaunchedEffect(insetsJs) { web.evaluateJavascript(insetsJs, null) }
    Box(Modifier.fillMaxSize().background(L.bg).imePadding()) {
        AndroidView({ web }, Modifier.fillMaxSize())
        if (loading && failed == null) CircularProgressIndicator(Modifier.align(Alignment.Center).size(28.dp), color = LocalAccent.current, strokeWidth = 2.dp)
        failed?.let { msg ->
            Column(Modifier.fillMaxSize().background(L.bg).padding(28.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                Wordmark(56)
                Spacer(Modifier.height(16.dp))
                Text(msg, color = L.bone, textAlign = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Text("Is the PC on, on the same Wi-Fi (or Tailscale), with npm run remote running?", color = L.mute, fontSize = 13.sp, textAlign = TextAlign.Center)
                Spacer(Modifier.height(22.dp))
                Row {
                    Button(onClick = { failed = null; loading = true; web.reload() }, shape = RoundedCornerShape(12.dp)) { Text("Try again", fontWeight = FontWeight.SemiBold) }
                    Spacer(Modifier.width(8.dp))
                    TextButton(onClick = openSetup) { Text("Connection", color = L.dim) }
                }
            }
        }
    }
}

private fun openOutside(ctx: Context, uri: Uri) {
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
}

/** <input type=file>: the camera, the gallery or any file, handed back to the page */
class FilePicker(private val ctx: Context) {
    private var cb: ValueCallback<Array<Uri>>? = null
    private var shot: Uri? = null

    fun start(cb: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Intent {
        this.cb?.onReceiveValue(null)
        this.cb = cb
        val files = params.createIntent().apply {
            if (params.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }
        val dir = File(ctx.cacheDir, "camera").apply { mkdirs() }
        val file = File(dir, "photo-${System.currentTimeMillis()}.jpg")
        shot = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
        val camera = Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, shot)
            .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return Intent.createChooser(files, "Add to lilith").putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(camera))
    }

    fun done(code: Int, data: Intent?) {
        val c = cb ?: return
        cb = null
        if (code != Activity.RESULT_OK) return c.onReceiveValue(null)
        val picked = data?.clipData?.let { cd -> Array(cd.itemCount) { cd.getItemAt(it).uri } } ?: data?.data?.let { arrayOf(it) }
        val photo = shot?.takeIf { picked == null && (ctx.contentResolver.openInputStream(it)?.use { s -> s.available() } ?: 0) > 0 }
        c.onReceiveValue(picked ?: photo?.let { arrayOf(it) })
    }
}

/** what the page can ask of the phone: window.LilithAndroid */
class Bridge(private val activity: ComponentActivity, private val openSetup: () -> Unit) {
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var queued: String? = null

    @JavascriptInterface
    fun save(base64: String, name: String, mime: String) {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        val safe = name.replace(Regex("[\\\\/:*?\"<>|]"), "").ifBlank { "lilith" }
        runCatching {
            val uri = if (Build.VERSION.SDK_INT >= 29) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safe); put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val r = activity.contentResolver
                val u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)!!
                r.openOutputStream(u)!!.use { it.write(bytes) }; u
            } else {
                val f = File(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), safe)
                f.writeBytes(bytes)
                FileProvider.getUriForFile(activity, "${activity.packageName}.files", f)
            }
            activity.runOnUiThread {
                Toast.makeText(activity, "saved $safe to Downloads", Toast.LENGTH_SHORT).show()
                runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
            }
        }.onFailure { e -> activity.runOnUiThread { Toast.makeText(activity, "couldn't save: ${e.message}", Toast.LENGTH_LONG).show() } }
    }

    @JavascriptInterface
    fun speak(text: String) {
        val t = tts
        if (t == null) {
            queued = text
            tts = TextToSpeech(activity) { ok -> ttsReady = ok == TextToSpeech.SUCCESS; if (ttsReady) queued?.let { say(it) }; queued = null }
        } else if (ttsReady) say(text)
    }

    private fun say(text: String) {
        val t = tts ?: return
        t.setSpeechRate(1.05f)
        // the engine takes ~4000 characters at a time
        text.chunked(3800).forEachIndexed { i, part -> t.speak(part, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, "lilith$i") }
    }

    @JavascriptInterface fun speaking(): Boolean = tts?.isSpeaking == true || queued != null
    @JavascriptInterface fun stopSpeaking() { queued = null; tts?.stop() }
    @JavascriptInterface fun connection() { activity.runOnUiThread(openSetup) }
    @JavascriptInterface fun takeShared(): String? = Incoming.take()

    fun close() { tts?.shutdown(); tts = null }
}
