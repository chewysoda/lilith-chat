package chat.lilith.remote

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.os.Bundle
import android.text.method.LinkMovementMethod
import android.util.TypedValue
import android.widget.TextView
import androidx.activity.ComponentActivity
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
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.viewmodel.compose.viewModel
import io.noties.markwon.Markwon
import io.noties.markwon.ext.strikethrough.StrikethroughPlugin
import io.noties.markwon.ext.tables.TablePlugin
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date

private val Dark = darkColorScheme(
    primary = Color(0xFFD7A6F0),
    onPrimary = Color(0xFF2B0F3A),
    primaryContainer = Color(0xFF4A2A5E),
    onPrimaryContainer = Color(0xFFF3DDFF),
    secondaryContainer = Color(0xFF2E2736),
    background = Color(0xFF141118),
    surface = Color(0xFF141118),
    surfaceContainer = Color(0xFF1D1922),
    surfaceContainerHigh = Color(0xFF26212C),
    onSurface = Color(0xFFEAE1EE),
    onSurfaceVariant = Color(0xFFB8AEBF),
    error = Color(0xFFFF8A8A),
)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = Dark) {
                val vm: ChatModel = viewModel()
                var setup by remember { mutableStateOf(!vm.paired) }
                if (setup) PairScreen(vm, canCancel = vm.paired) { setup = false }
                else ChatScreen(vm) { setup = true }
            }
        }
    }
}

@Composable
fun PairScreen(vm: ChatModel, canCancel: Boolean, done: () -> Unit) {
    var addr by remember { mutableStateOf(vm.address) }
    var tok by remember { mutableStateOf(vm.token) }
    if (canCancel) BackHandler { done() }
    Surface(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxSize().systemBarsPadding().imePadding().padding(24.dp),
            verticalArrangement = Arrangement.Center,
        ) {
            Text("lilith", fontSize = 40.sp, fontStyle = FontStyle.Italic, fontFamily = FontFamily.Serif, color = MaterialTheme.colorScheme.primary)
            Text("chat with lilith on your PC", color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(28.dp))
            OutlinedTextField(
                addr, { addr = it }, Modifier.fillMaxWidth(), singleLine = true,
                label = { Text("PC address") }, placeholder = { Text("100.x.y.z:7478") },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
            )
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(
                tok, { tok = it }, Modifier.fillMaxWidth(), singleLine = true,
                label = { Text("Token") }, placeholder = { Text("abcd-efgh-…") },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
            )
            Spacer(Modifier.height(8.dp))
            Text(
                "On the PC, run  npm run remote  in the lilith-chat folder. It prints the address and token. " +
                    "Use the Tailscale address (100.…) to reach it from anywhere.",
                fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            vm.status?.let { Spacer(Modifier.height(12.dp)); Text(it, color = MaterialTheme.colorScheme.error, fontSize = 14.sp) }
            Spacer(Modifier.height(20.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Button(onClick = { vm.pair(addr, tok) { if (it) done() } }, enabled = !vm.connecting && addr.isNotBlank() && tok.isNotBlank()) {
                    Text(if (vm.connecting) "connecting…" else "Connect")
                }
                if (canCancel) TextButton(onClick = done) { Text("Cancel") }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatScreen(vm: ChatModel, openSetup: () -> Unit) {
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(vm.toast) { vm.toast?.let { snack.showSnackbar(it); vm.toast = null } }
    BackHandler(drawer.isOpen) { scope.launch { drawer.close() } }

    ModalNavigationDrawer(drawerState = drawer, drawerContent = {
        ModalDrawerSheet(drawerContainerColor = MaterialTheme.colorScheme.surfaceContainer) {
            Column(Modifier.fillMaxHeight().padding(vertical = 12.dp)) {
                Text("lilith", Modifier.padding(horizontal = 20.dp, vertical = 8.dp), fontSize = 28.sp, fontStyle = FontStyle.Italic, fontFamily = FontFamily.Serif, color = MaterialTheme.colorScheme.primary)
                NavigationDrawerItem(
                    label = { Text("New chat") }, selected = false, icon = { Icon(Icons.Default.Add, null) },
                    onClick = { vm.newChat(); scope.launch { drawer.close() } }, modifier = Modifier.padding(horizontal = 12.dp),
                )
                HorizontalDivider(Modifier.padding(vertical = 8.dp))
                LazyColumn(Modifier.weight(1f)) {
                    items(vm.chats, key = { it.id }) { c ->
                        var menu by remember { mutableStateOf(false) }
                        Box {
                            NavigationDrawerItem(
                                label = {
                                    Column {
                                        Text(c.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(c.updated)) + " · " + c.model.substringAfterLast('/'), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                                    }
                                },
                                selected = c.id == vm.chatId,
                                onClick = { vm.open(c.id); scope.launch { drawer.close() } },
                                badge = { IconButton(onClick = { menu = true }) { Icon(Icons.Default.MoreVert, "more") } },
                                modifier = Modifier.padding(horizontal = 12.dp),
                            )
                            DropdownMenu(menu, { menu = false }) {
                                DropdownMenuItem(text = { Text("Delete") }, leadingIcon = { Icon(Icons.Default.Delete, null) }, onClick = { menu = false; vm.delete(c.id) })
                            }
                        }
                    }
                }
                HorizontalDivider()
                NavigationDrawerItem(
                    label = { Text("Connection") }, selected = false, icon = { Icon(Icons.Default.Settings, null) },
                    onClick = { scope.launch { drawer.close() }; openSetup() }, modifier = Modifier.padding(horizontal = 12.dp),
                )
            }
        }
    }) {
        Scaffold(
            snackbarHost = { SnackbarHost(snack) },
            topBar = {
                TopAppBar(
                    navigationIcon = { IconButton(onClick = { vm.refresh(); scope.launch { drawer.open() } }) { Icon(Icons.Default.Menu, "chats") } },
                    title = { ModelPicker(vm) },
                    actions = {
                        WebPicker(vm)
                        IconButton(onClick = { vm.newChat() }) { Icon(Icons.Default.Edit, "new chat") }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
                )
            },
            bottomBar = { Composer(vm) },
        ) { pad ->
            Column(Modifier.padding(pad).fillMaxSize()) {
                vm.status?.let {
                    Surface(color = MaterialTheme.colorScheme.errorContainer.copy(alpha = .35f), modifier = Modifier.fillMaxWidth().clickable { vm.refresh() }) {
                        Text("$it  (tap to retry)", Modifier.padding(12.dp), fontSize = 13.sp)
                    }
                }
                Log(vm, Modifier.weight(1f))
            }
        }
    }
}

@Composable
fun ModelPicker(vm: ChatModel) {
    var open by remember { mutableStateOf(false) }
    Box {
        Row(Modifier.clip(RoundedCornerShape(8.dp)).clickable { vm.refresh(); open = true }.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(vm.modelInfo()?.short ?: vm.model.ifEmpty { "pick a model" }, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 17.sp, modifier = Modifier.weight(1f, fill = false))
            Icon(Icons.Default.ArrowDropDown, null)
        }
        DropdownMenu(open, { open = false }) {
            for (kind in listOf("ollama", "llama", "claude")) {
                val ms = vm.models.filter { it.kind == kind }
                if (ms.isEmpty()) continue
                Text(kind, Modifier.padding(horizontal = 16.dp, vertical = 4.dp), fontSize = 12.sp, color = MaterialTheme.colorScheme.primary)
                for (m in ms) DropdownMenuItem(
                    text = {
                        Column {
                            Text(m.short)
                            val tags = listOfNotNull(m.params.takeIf { it.isNotEmpty() }, "vision".takeIf { m.vision }, "thinking".takeIf { "thinking" in m.caps }, "tools".takeIf { "tools" in m.caps })
                            if (tags.isNotEmpty()) Text(tags.joinToString(" · "), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    },
                    trailingIcon = { if (m.name == vm.model) Icon(Icons.Default.Check, null) },
                    onClick = { vm.pickModel(m.name); open = false },
                )
            }
            if (vm.models.isEmpty()) DropdownMenuItem(text = { Text("no models (is the PC reachable?)") }, onClick = { open = false })
        }
    }
}

@Composable
fun WebPicker(vm: ChatModel) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) {
            Icon(if (vm.webShown == "off") Icons.Default.CloudOff else Icons.Default.Public, "web search",
                tint = if (vm.webShown == "always") MaterialTheme.colorScheme.primary else LocalContentColor.current)
        }
        DropdownMenu(open, { open = false }) {
            for ((mode, label) in listOf("auto" to "Web: model decides", "always" to "Web: search every message", "off" to "Web: off")) {
                DropdownMenuItem(text = { Text(label) }, trailingIcon = { if (vm.webShown == mode) Icon(Icons.Default.Check, null) }, onClick = { vm.pickWeb(mode); open = false })
            }
        }
    }
}

@Composable
fun Log(vm: ChatModel, modifier: Modifier) {
    val list = rememberLazyListState()
    val last = vm.messages.lastOrNull()
    // follow the reply as it streams in
    LaunchedEffect(vm.messages.size, last?.content?.length, last?.thinking?.length, last?.steps?.size) {
        if (vm.messages.isNotEmpty()) list.scrollToItem(vm.messages.size - 1, Int.MAX_VALUE)
    }
    if (vm.messages.isEmpty()) {
        Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text("what do you want?", fontSize = 26.sp, fontStyle = FontStyle.Italic, fontFamily = FontFamily.Serif, color = MaterialTheme.colorScheme.primary)
                Text("running on your PC", color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp)
            }
        }
        return
    }
    LazyColumn(modifier.fillMaxWidth(), state = list, contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        itemsIndexed(vm.messages) { i, m ->
            when (m.role) {
                "user" -> UserBubble(vm, m)
                "assistant" -> Reply(vm, m, live = vm.generating && i == vm.messages.lastIndex, canRetry = !vm.generating && i == vm.messages.lastIndex)
                else -> Text(m.content, fontSize = 13.sp, fontStyle = FontStyle.Italic, color = if (m.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun UserBubble(vm: ChatModel, m: Msg) {
    val ctx = LocalContext.current
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
        if (m.images.isNotEmpty()) LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(m.images) { RemoteImage(vm, it.id, Modifier.size(120.dp)) }
        }
        if (m.content.isNotEmpty()) Surface(
            color = MaterialTheme.colorScheme.primaryContainer,
            shape = RoundedCornerShape(18.dp, 18.dp, 4.dp, 18.dp),
            modifier = Modifier.widthIn(max = 320.dp).padding(top = 4.dp).combinedClickable(onClick = {}, onLongClick = { copy(ctx, m.content) }),
        ) { Text(m.content, Modifier.padding(horizontal = 14.dp, vertical = 10.dp), color = MaterialTheme.colorScheme.onPrimaryContainer) }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun Reply(vm: ChatModel, m: Msg, live: Boolean, canRetry: Boolean) {
    val ctx = LocalContext.current
    var showThink by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().animateContentSize()) {
        if (m.thinking.isNotBlank()) {
            Row(Modifier.clip(RoundedCornerShape(6.dp)).clickable { showThink = !showThink }.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(if (showThink) Icons.Default.ExpandLess else Icons.Default.ExpandMore, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(if (live && m.content.isEmpty()) "thinking…" else "thought", fontSize = 13.sp, fontStyle = FontStyle.Italic, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (showThink) Text(m.thinking.trim(), Modifier.padding(start = 18.dp, bottom = 6.dp), fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        for (s in m.steps) if (s.name.isNotEmpty()) {
            val label = when (s.name) { "web_search" -> "searched"; "image_search" -> "looked for pictures"; "search_sources" -> "checked your sources"; "fetch_page", "read_page" -> "read"; else -> s.name }
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 1.dp)) {
                if (s.status == "running") CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp)
                else Icon(if (s.status == "error") Icons.Default.ErrorOutline else Icons.Default.Search, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.width(6.dp))
                Text("$label ${s.arg}".trim(), fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (m.content.isNotEmpty()) Box(Modifier.combinedClickable(onClick = {}, onLongClick = { copy(ctx, m.content) })) { Markdown(m.content) }
        else if (live && m.thinking.isEmpty() && m.steps.isEmpty()) Row(Modifier.padding(vertical = 6.dp)) { Dots() }
        m.error?.let { Text(it, color = MaterialTheme.colorScheme.error, fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp)) }
        if (!live) Row(verticalAlignment = Alignment.CenterVertically) {
            Text((if (m.stopped) "stopped · " else "") + m.footer(), fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = .7f), modifier = Modifier.weight(1f))
            if (m.content.isNotEmpty()) IconButton(onClick = { copy(ctx, m.content) }, Modifier.size(32.dp)) { Icon(Icons.Default.ContentCopy, "copy", Modifier.size(16.dp)) }
            if (canRetry) IconButton(onClick = { vm.retry() }, Modifier.size(32.dp)) { Icon(Icons.Default.Refresh, "retry", Modifier.size(16.dp)) }
        }
    }
}

@Composable
fun Dots() {
    val t = rememberInfiniteTransition(label = "dots")
    for (i in 0..2) {
        val a by t.animateFloat(.25f, 1f, infiniteRepeatable(tween(600, delayMillis = i * 180), RepeatMode.Reverse), label = "d$i")
        Box(Modifier.padding(end = 5.dp).size(7.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary.copy(alpha = a)))
    }
}

@Composable
fun Markdown(text: String) {
    val ctx = LocalContext.current
    val color = MaterialTheme.colorScheme.onSurface.toArgb()
    val link = MaterialTheme.colorScheme.primary.toArgb()
    val markwon = remember { Markwon.builder(ctx).usePlugin(TablePlugin.create(ctx)).usePlugin(StrikethroughPlugin.create()).build() }
    AndroidView(
        factory = { c -> TextView(c).apply {
            setTextColor(color); setLinkTextColor(link)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            setLineSpacing(0f, 1.15f)
            movementMethod = LinkMovementMethod.getInstance()
        } },
        update = { markwon.setMarkdown(it, mathless(text)) },
        modifier = Modifier.fillMaxWidth(),
    )
}

/** Markwon has no LaTeX here: show $x^2$ as code rather than as a mess of symbols */
private fun mathless(s: String) = s
    .replace(Regex("\\$\\$([\\s\\S]+?)\\$\\$")) { "\n```\n" + it.groupValues[1].trim() + "\n```\n" }
    .replace(Regex("(?<![\\\\\\w$])\\$([^\\s$][^$\\n]*?[^\\s$]|[^\\s$])\\$(?![\\w$])")) { "`" + it.groupValues[1] + "`" }
    .replace(Regex("\\\\\\[([\\s\\S]+?)\\\\\\]")) { "\n```\n" + it.groupValues[1].trim() + "\n```\n" }
    .replace(Regex("\\\\\\((.+?)\\\\\\)")) { "`" + it.groupValues[1] + "`" }

@Composable
fun RemoteImage(vm: ChatModel, id: String, modifier: Modifier) {
    val bmp by produceState<Bitmap?>(null, id) { value = vm.bitmap(id) }
    Box(modifier.clip(RoundedCornerShape(12.dp)).background(MaterialTheme.colorScheme.surfaceContainerHigh), contentAlignment = Alignment.Center) {
        bmp?.let { Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
            ?: Icon(Icons.Default.Image, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
fun Composer(vm: ChatModel) {
    val ctx = LocalContext.current
    var text by rememberSaveable { mutableStateOf("") }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(4)) { uris -> uris.forEach { vm.attach(ctx, it) } }
    Surface(color = MaterialTheme.colorScheme.background) {
        Column(Modifier.navigationBarsPadding().imePadding().padding(horizontal = 10.dp, vertical = 8.dp)) {
            if (vm.pending.isNotEmpty() || vm.uploading > 0) LazyRow(Modifier.padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(vm.pending.toList()) { p ->
                    Box {
                        Image(p.thumb.asImageBitmap(), null, Modifier.size(64.dp).clip(RoundedCornerShape(10.dp)), contentScale = ContentScale.Crop)
                        Icon(Icons.Default.Close, "remove", Modifier.align(Alignment.TopEnd).padding(2.dp).size(20.dp).clip(CircleShape).background(Color(0xAA000000)).clickable { vm.unattach(p) }, tint = Color.White)
                    }
                }
                if (vm.uploading > 0) item { Box(Modifier.size(64.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp)) } }
            }
            Row(verticalAlignment = Alignment.Bottom) {
                IconButton(onClick = { pick.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }) { Icon(Icons.Default.AddPhotoAlternate, "add a picture") }
                TextField(
                    text, { text = it }, Modifier.weight(1f),
                    placeholder = { Text("message lilith") },
                    maxLines = 6,
                    shape = RoundedCornerShape(24.dp),
                    colors = TextFieldDefaults.colors(
                        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                        focusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh, unfocusedContainerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
                    ),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
                Spacer(Modifier.width(6.dp))
                if (vm.generating) FilledIconButton(onClick = { vm.stop() }) { Icon(Icons.Default.Stop, "stop") }
                else FilledIconButton(onClick = { if (vm.send(text)) text = "" }, enabled = (text.isNotBlank() || vm.pending.isNotEmpty()) && vm.uploading == 0) {
                    Icon(Icons.AutoMirrored.Filled.Send, "send")
                }
            }
        }
    }
}

private fun copy(ctx: Context, s: String) {
    (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("lilith", s))
}
