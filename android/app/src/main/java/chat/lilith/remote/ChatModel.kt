package chat.lilith.remote

import android.app.Application
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Call
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.random.Random

data class ModelInfo(val name: String, val kind: String, val params: String, val caps: List<String>) {
    val short get() = name.replace(Regex("^hf\\.co/[^/]+/"), "").replace(Regex("-GGUF", RegexOption.IGNORE_CASE), "")
    val vision get() = "vision" in caps
}

data class Step(val name: String, val arg: String, val status: String, val info: String)
data class ImageRef(val id: String, val w: Int, val h: Int, val label: String)
data class ChatSummary(val id: String, val title: String, val model: String, val updated: Long, val n: Int)

/** One message. Keeps the desktop app's JSON so fields this app doesn't know about survive a save. */
class Msg(val raw: JSONObject) {
    val role: String = raw.optString("role")
    val time: Long = raw.optLong("time", System.currentTimeMillis())
    val model: String = raw.optString("model")
    var content by mutableStateOf(raw.optString("content"))
    var thinking by mutableStateOf(raw.optString("thinking"))
    var error by mutableStateOf(raw.optString("error").takeIf { it.isNotEmpty() })
    var stopped by mutableStateOf(raw.optBoolean("stopped"))
    var stats by mutableStateOf(raw.optJSONObject("stats"))
    var ms by mutableStateOf(raw.optLong("ms"))
    val steps = mutableStateListOf<Step>().apply {
        raw.optJSONArray("steps")?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let { add(stepOf(it)) } }
    }
    val images: List<ImageRef> = raw.optJSONArray("images")?.let { a ->
        (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { ImageRef(it.optString("id"), it.optInt("w"), it.optInt("h"), it.optString("label")) }
    } ?: emptyList()
    var trail: JSONArray? = raw.optJSONArray("trail")

    fun toJson(): JSONObject = JSONObject(raw.toString()).apply {
        put("content", content)
        if (role == "assistant") {
            put("thinking", thinking)
            put("steps", JSONArray(steps.map { JSONObject().put("name", it.name).put("arg", it.arg).put("status", it.status).put("info", it.info) }))
            error?.let { put("error", it) } ?: remove("error")
            if (stopped) put("stopped", true)
            stats?.let { put("stats", it) }
            if (ms > 0) put("ms", ms)
            trail?.let { put("trail", it) }
        }
        remove("thinkOpen")
    }

    /** "qwen3 · 41 tok/s · 6.2s" */
    fun footer(): String {
        val parts = mutableListOf<String>()
        if (model.isNotEmpty()) parts += model.substringAfterLast('/')
        stats?.let { s ->
            val n = s.optDouble("eval_count", 0.0); val d = s.optDouble("eval_duration", 0.0)
            if (n > 0 && d > 0) parts += "%.0f tok/s".format(n / (d / 1e9))
        }
        if (ms > 0) parts += "%.1fs".format(ms / 1000.0)
        return parts.joinToString(" · ")
    }

    companion object {
        fun stepOf(j: JSONObject) = Step(j.optString("name"), j.optString("arg"), j.optString("status"), j.optString("info"))
        fun user(text: String, images: List<ImageRef>) = Msg(JSONObject().put("role", "user").put("content", text).put("time", System.currentTimeMillis()).apply {
            if (images.isNotEmpty()) put("images", JSONArray(images.map { JSONObject().put("id", it.id).put("w", it.w).put("h", it.h).put("label", it.label) }))
        })
        fun assistant(model: String) = Msg(JSONObject().put("role", "assistant").put("model", model).put("content", "").put("time", System.currentTimeMillis()))
        fun note(text: String) = Msg(JSONObject().put("role", "note").put("content", text).put("error", true))
    }
}

class Pending(val ref: ImageRef?, val thumb: Bitmap, var failed: String? = null)

class ChatModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("lilith", Context.MODE_PRIVATE)

    var address by mutableStateOf(prefs.getString("address", "") ?: "")
        private set
    var token by mutableStateOf(prefs.getString("token", "") ?: "")
        private set
    val paired get() = address.isNotBlank() && token.isNotBlank()
    private var api: Api? = if (paired) Api(address, token) else null

    var status by mutableStateOf<String?>(null) // connection trouble, shown on top
    var toast by mutableStateOf<String?>(null)
    var connecting by mutableStateOf(false)

    val models = mutableStateListOf<ModelInfo>()
    var model by mutableStateOf(prefs.getString("model", "") ?: "")
    var web by mutableStateOf(prefs.getString("web", "") ?: "") // "" = whatever the PC is set to
    private var pcWeb = "auto"
    private var study: JSONObject? = null
    val chats = mutableStateListOf<ChatSummary>()

    // the open chat
    var chatId by mutableStateOf(newId())
        private set
    private var chatRaw = JSONObject()
    var title by mutableStateOf("")
    val messages = mutableStateListOf<Msg>()
    val pending = mutableStateListOf<Pending>()
    var uploading by mutableStateOf(0)
    var generating by mutableStateOf(false)
        private set
    private var call: Call? = null

    // her, as on the desktop: what she's saying, how she feels, and when the last token landed (for her mouth)
    var speech by mutableStateOf(hello())
    var mood by mutableStateOf("calm")
    var moodUntil = 0L
    var lastTok = 0L
    var lastAct = System.currentTimeMillis()
    private var phase = ""
    fun say(kind: String) { HER[kind]?.let { speech = it.random() } }
    fun setMood(m: String, ms: Long = 4000) { mood = m; moodUntil = System.currentTimeMillis() + ms }
    val lavender get() = modelInfo()?.kind == "claude" || model.startsWith("claude")

    init { if (paired) refresh() }

    fun pair(addr: String, tok: String, done: (Boolean) -> Unit) {
        val a = Api(addr, tok.trim())
        connecting = true; status = null
        viewModelScope.launch {
            try {
                a.state()
                address = addr.trim(); token = tok.trim(); api = a
                prefs.edit().putString("address", address).putString("token", token).apply()
                refresh()
                done(true)
            } catch (e: Exception) {
                status = e.message; done(false)
            } finally { connecting = false }
        }
    }

    fun unpair() {
        prefs.edit().remove("token").apply()
        token = ""; api = null; models.clear(); chats.clear()
    }

    fun refresh() {
        val a = api ?: return
        viewModelScope.launch {
            try {
                val s = a.state()
                val settings = s.optJSONObject("settings") ?: JSONObject()
                pcWeb = settings.optString("web", "auto")
                study = settings.optJSONObject("study")
                val ms = s.optJSONArray("models") ?: JSONArray()
                models.clear()
                for (i in 0 until ms.length()) ms.optJSONObject(i)?.let { m ->
                    val caps = m.optJSONArray("caps")?.let { c -> (0 until c.length()).map { c.optString(it) } } ?: emptyList()
                    models += ModelInfo(m.optString("name"), m.optString("kind"), m.optString("params"), caps)
                }
                if (models.none { it.name == model }) model = settings.optString("model").takeIf { n -> models.any { it.name == n } } ?: models.firstOrNull()?.name.orEmpty()
                if (!s.optBoolean("ollama", true) && models.none { it.kind == "claude" }) toast = "ollama isn't running on the PC"
                loadChats(s.optJSONArray("chats"))
                status = null
            } catch (e: Exception) { status = e.message }
        }
    }

    private fun loadChats(a: JSONArray?) {
        a ?: return
        chats.clear()
        for (i in 0 until a.length()) a.optJSONObject(i)?.let {
            chats += ChatSummary(it.optString("id"), it.optString("title", "untitled"), it.optString("model"), it.optLong("updated"), it.optInt("n"))
        }
    }

    private fun reloadChats() {
        val a = api ?: return
        viewModelScope.launch { runCatching { loadChats(a.chats()) } }
    }

    fun pickModel(name: String) { model = name; prefs.edit().putString("model", name).apply() }
    fun pickWeb(mode: String) { web = mode; prefs.edit().putString("web", mode).apply() }
    val webShown get() = web.ifEmpty { pcWeb }
    fun modelInfo(name: String = model) = models.firstOrNull { it.name == name }

    fun newChat() {
        if (generating) stop()
        chatId = newId(); chatRaw = JSONObject(); title = ""; messages.clear(); pending.clear()
    }

    fun open(id: String) {
        val a = api ?: return
        if (generating) stop()
        viewModelScope.launch {
            try {
                val c = a.chat(id)
                chatRaw = c; chatId = id; title = c.optString("title")
                messages.clear(); pending.clear()
                c.optJSONArray("messages")?.let { m -> for (i in 0 until m.length()) m.optJSONObject(i)?.let { messages += Msg(it) } }
                c.optString("model").takeIf { n -> models.any { it.name == n } }?.let { pickModel(it) }
            } catch (e: Exception) { toast = e.message }
        }
    }

    fun delete(id: String) {
        val a = api ?: return
        viewModelScope.launch {
            runCatching { a.deleteChat(id) }.onFailure { toast = it.message }
            if (id == chatId) newChat()
            reloadChats()
        }
    }

    fun attach(ctx: Context, uri: Uri) {
        val a = api ?: return
        uploading++
        viewModelScope.launch {
            try {
                val (bytes, w, h, thumb) = withContext(Dispatchers.IO) { shrink(ctx, uri) }
                val id = a.uploadImage(bytes, "image/jpeg")
                val n = chatRaw.optInt("imgCount", 0) + pending.size + 1
                pending += Pending(ImageRef(id, w, h, "img$n"), thumb)
            } catch (e: Exception) { toast = "couldn't add the picture: ${e.message}" }
            finally { uploading-- }
        }
    }

    fun unattach(p: Pending) { pending.remove(p) }

    fun send(text: String): Boolean {
        val t = text.trim()
        if (generating || uploading > 0) return false
        if (t.isEmpty() && pending.isEmpty()) return false
        if (model.isEmpty()) { toast = "pick a model first"; return false }
        val imgs = pending.mapNotNull { it.ref }
        if (imgs.isNotEmpty()) {
            chatRaw.put("imgCount", chatRaw.optInt("imgCount", 0) + imgs.size)
            if (modelInfo()?.vision == false) toast = "${modelInfo()?.short} can't see pictures. Pick one with vision, or Claude"
        }
        pending.clear()
        messages += Msg.user(t, imgs)
        lastAct = System.currentTimeMillis(); say("wait")
        if (title.isEmpty()) title = t.ifEmpty { "picture" }.replace(Regex("\\s+"), " ").take(60)
        reply()
        return true
    }

    fun retry() {
        if (generating) return
        val i = messages.indexOfLast { it.role == "user" }
        if (i < 0) return
        while (messages.size > i + 1) messages.removeAt(messages.size - 1)
        if (modelInfo()?.kind == "claude") chatRaw.optJSONObject("claude")?.remove("sid")
        reply()
    }

    private fun reply() {
        val a = api ?: return
        val history = JSONArray(messages.filter { it.role != "note" }.map { it.toJson().apply { remove("thinking") } })
        val msg = Msg.assistant(model)
        messages += msg
        val isClaude = modelInfo()?.kind == "claude"
        val body = JSONObject()
            .put("model", model)
            .put("messages", history)
            .put("web", webShown)
            .put("claudeSid", if (isClaude) chatRaw.optJSONObject("claude")?.optString("sid")?.takeIf { it.isNotEmpty() } ?: JSONObject.NULL else JSONObject.NULL)
        study?.let { body.put("study", it) }
        val c = a.startReply(body)
        call = c
        generating = true
        phase = ""
        val start = System.currentTimeMillis()
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    a.readEvents(c) { ev, d -> viewModelScope.launch(Dispatchers.Main.immediate) { onEvent(msg, ev, d) } }
                }
            } catch (e: Exception) {
                if (c.isCanceled()) msg.stopped = true else msg.error = e.message ?: "the reply broke off"
            } finally {
                when {
                    msg.stopped -> say("stop")
                    msg.error != null -> { say("error"); setMood("worried", 6000) }
                    else -> { say("done"); setMood("happy") }
                }
                lastAct = System.currentTimeMillis()
                if (msg.ms == 0L) msg.ms = System.currentTimeMillis() - start
                generating = false; call = null
                save()
            }
        }
    }

    private fun onEvent(msg: Msg, ev: String, d: JSONObject) {
        when (ev) {
            "think" -> { if (phase != "think") { phase = "think"; say("thinking") }; msg.thinking += d.optString("text") }
            "delta" -> { if (phase != "answer") { phase = "answer"; say("answer") }; lastTok = System.currentTimeMillis(); msg.content += d.optString("text") }
            "trim" -> msg.content = msg.content.dropLast(d.optInt("n"))
            "replace" -> msg.content = msg.content.dropLast(d.optInt("from")) + d.optString("text")
            "step" -> {
                val i = d.optInt("i"); val s = Msg.stepOf(d.optJSONObject("step") ?: JSONObject())
                while (msg.steps.size <= i) msg.steps += Step("", "", "", "")
                if (s.status == "running" && msg.steps[i].status != "running") when (s.name) { "web_search", "fetch_page", "read_page" -> say("search"); "image_search" -> say("pics") }
                msg.steps[i] = s
            }
            "note" -> { val i = messages.indexOf(msg); if (i >= 0) messages.add(i, Msg.note(d.optString("text"))) }
            "claude" -> {
                val old = chatRaw.optJSONObject("claude") ?: JSONObject()
                chatRaw.put("claude", JSONObject(old.toString()).put("sid", d.opt("sid")).put("ctx", d.opt("ctx"))
                    .put("window", d.opt("window") ?: old.opt("window")).put("cost", old.optDouble("cost", 0.0) + d.optDouble("cost", 0.0)))
            }
            "done" -> {
                msg.stats = d.optJSONObject("stats"); msg.ms = d.optLong("ms")
                d.optJSONArray("trail")?.takeIf { it.length() > 0 }?.let { msg.trail = it }
            }
            "error" -> msg.error = d.optString("text")
        }
    }

    fun stop() { call?.cancel() }

    private fun save() {
        val a = api ?: return
        if (messages.isEmpty()) return
        val c = JSONObject(chatRaw.toString())
            .put("id", chatId).put("title", title).put("model", model)
            .put("messages", JSONArray(messages.map { it.toJson() }))
        if (!c.has("created")) c.put("created", System.currentTimeMillis())
        chatRaw = c
        viewModelScope.launch {
            runCatching { a.saveChat(chatId, c) }.onFailure { toast = "couldn't save the chat on the PC: ${it.message}" }
            reloadChats()
        }
    }

    // pictures for old messages, fetched from the PC once
    private val imgCache = android.util.LruCache<String, Bitmap>(24)
    suspend fun bitmap(id: String): Bitmap? {
        imgCache.get(id)?.let { return it }
        val a = api ?: return null
        return runCatching {
            val b = a.image(id)
            withContext(Dispatchers.Default) { BitmapFactory.decodeByteArray(b, 0, b.size) }
        }.getOrNull()?.also { imgCache.put(id, it) }
    }

    companion object {
        fun newId(): String {
            val f = SimpleDateFormat("yyyyMMddHHmmss", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
            return f.format(Date()) + "-" + (1..4).map { "abcdefghijklmnopqrstuvwxyz0123456789"[Random.nextInt(36)] }.joinToString("")
        }

        data class Shrunk(val bytes: ByteArray, val w: Int, val h: Int, val thumb: Bitmap)

        /** a phone photo is 12+ MP: send at most 1600 px on the long side, as JPEG */
        fun shrink(ctx: Context, uri: Uri): Shrunk {
            val src = ctx.contentResolver.openInputStream(uri)!!.use { it.readBytes() }
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(src, 0, src.size, bounds)
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1600) sample *= 2
            var bmp = BitmapFactory.decodeByteArray(src, 0, src.size, BitmapFactory.Options().apply { inSampleSize = sample })
                ?: throw IllegalArgumentException("not a picture")
            bmp = rotate(ctx, uri, bmp)
            val scale = 1600f / maxOf(bmp.width, bmp.height)
            if (scale < 1f) bmp = Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true)
            val out = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.JPEG, 88, out)
            val t = 160f / maxOf(bmp.width, bmp.height)
            return Shrunk(out.toByteArray(), bmp.width, bmp.height, Bitmap.createScaledBitmap(bmp, (bmp.width * t).toInt().coerceAtLeast(1), (bmp.height * t).toInt().coerceAtLeast(1), true))
        }

        private fun rotate(ctx: Context, uri: Uri, bmp: Bitmap): Bitmap {
            val deg = runCatching {
                ctx.contentResolver.openInputStream(uri)!!.use {
                    when (android.media.ExifInterface(it).getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, 1)) {
                        6 -> 90f; 3 -> 180f; 8 -> 270f; else -> 0f
                    }
                }
            }.getOrDefault(0f)
            if (deg == 0f) return bmp
            val m = android.graphics.Matrix().apply { postRotate(deg) }
            return Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
        }
    }
}

val HER = mapOf(
    "hello" to listOf("what fresh hell are we studying today?", "oh good, you're here. sit down.", "back again? fine. what's broken.", "snap it, send it, i'll explain it ♱"),
    "thinking" to listOf("thinking… don't rush me", "big brain time. shh.", "overthinking it, as one does ✧", "thinking. try it sometime"),
    "answer" to listOf("okay, listen up", "here's the tea", "buckle up, buttercup", "pay attention, i'm only saying this once"),
    "search" to listOf("googling it like a peasant ⌕", "doomscrolling for you ⌕", "asking the internet. god help us ⌕"),
    "pics" to listOf("digging up a picture for you ◇", "finding a diagram, since words are hard ◇"),
    "wait" to listOf("ugh, fine. on it", "hold your damn horses", "gimme a sec", "processing your nonsense…"),
    "done" to listOf("done. clap for me", "nailed it, obviously", "there. happy now?", "that's some damn fine output ♱", "next. i dare you", "you're welcome, btw"),
    "stop" to listOf("fine. i'll shut up", "rude. stopping.", "wow, okay, cutting me off. noted."),
    "error" to listOf("well, shit. something broke ☠", "that went straight to hell", "error. not my fault btw"),
    "pat" to listOf("d-don't touch me… …okay one more", "hands off, creep ♡", "ugh, fine, you can pat me", "i'll bite. …do it again"),
    "idle" to listOf("you gonna type or just stare?", "tick tock, genius", "staring won't make it click", "bored. entertain me.", "study, damn it"),
    "wake" to listOf("huh?! i'm awake, i'm awake, damn"),
)

/** a hello for the time of day, like the desktop's greet() in quips.mjs */
fun hello(): String {
    val h = java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY)
    val lines = when {
        h < 5 -> listOf("it's late. why are we awake?", "the witching hour. my time ♱", "go to bed. …after this one question ☾")
        h < 8 -> listOf("up before the sun. psycho behaviour ☀", "early bird. i hate birds", "coffee first, then questions ☕")
        h < 12 -> listOf("morning. coffee's on you ☕", "good morning, i guess. what are we breaking today?", "morning, sunshine. ew ☀")
        h < 17 -> listOf("afternoon slump? i'll wake you up ♱", "post-lunch brain fog. let me fix that", "half the day's gone. what've we got?")
        h < 21 -> listOf("evening. homework o'clock ✎", "sun's down, i'm up ♱", "evening, darling. what fresh hell?")
        else -> listOf("night owl, huh? same ☾", "late-night cram session? say less ☾", "it's getting late. make it quick. or don't ☾")
    }
    return (lines + HER.getValue("hello")).random()
}
