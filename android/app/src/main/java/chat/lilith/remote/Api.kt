package chat.lilith.remote

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Talks to lilith's remote port on the PC (desktop/remote.mjs), which passes chat requests to the desktop server. */
class Api(address: String, private val token: String) {
    val base: String = normalize(address)

    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS) // replies stream for as long as the model thinks
        .build()

    private fun req(path: String) = Request.Builder().url(base + path).header("Authorization", "Bearer $token")

    private fun Response.check(): Response {
        if (isSuccessful) return this
        val msg = runCatching { JSONObject(body!!.string()).optString("error") }.getOrNull()
        close()
        throw IOException(
            when (code) {
                401 -> "wrong token. Run `npm run remote:pair` on the PC to see it"
                429 -> msg ?: "too many wrong tokens, wait 10 minutes"
                else -> msg?.takeIf { it.isNotBlank() } ?: "PC answered $code"
            }
        )
    }

    private suspend fun text(r: Request): String = withContext(Dispatchers.IO) {
        try { client.newCall(r).execute().check().use { it.body!!.string() } }
        catch (e: IOException) { throw friendly(e) }
    }

    suspend fun state() = JSONObject(text(req("/api/state").build()))
    suspend fun chats() = JSONArray(text(req("/api/chats").build()))
    suspend fun chat(id: String) = JSONObject(text(req("/api/chats/$id").build()))
    suspend fun saveChat(id: String, chat: JSONObject) {
        text(req("/api/chats/$id").put(chat.toString().toRequestBody(JSON)).build())
    }
    suspend fun deleteChat(id: String) { text(req("/api/chats/$id").delete().build()) }
    suspend fun uploadImage(bytes: ByteArray, type: String): String =
        JSONObject(text(req("/api/images").post(bytes.toRequestBody(type.toMediaType())).build())).getString("id")
    suspend fun image(id: String): ByteArray = withContext(Dispatchers.IO) {
        client.newCall(req("/img/$id").build()).execute().check().use { it.body!!.bytes() }
    }

    /** Start a reply. Events arrive on the calling (IO) thread; cancel the returned call to stop it. */
    fun startReply(body: JSONObject): Call = client.newCall(req("/api/chat").post(body.toString().toRequestBody(JSON)).build())

    /** Read the server-sent events of a reply until it ends. Blocking: call it on Dispatchers.IO. */
    fun readEvents(call: Call, onEvent: (String, JSONObject) -> Unit) {
        val res = try { call.execute().check() } catch (e: IOException) { throw friendly(e) }
        res.use {
            val src = it.body!!.source()
            var event: String? = null
            val data = StringBuilder()
            while (true) {
                val line = src.readUtf8Line() ?: break
                when {
                    line.isEmpty() -> {
                        if (event != null && data.isNotEmpty()) runCatching { JSONObject(data.toString()) }.getOrNull()?.let { j -> onEvent(event!!, j) }
                        event = null; data.setLength(0)
                    }
                    line.startsWith("event: ") -> event = line.removePrefix("event: ")
                    line.startsWith("data: ") -> data.append(line.removePrefix("data: "))
                }
            }
        }
    }

    private fun friendly(e: IOException): IOException {
        val m = e.message.orEmpty()
        return when {
            m.startsWith("wrong token") || m.startsWith("too many") || m.startsWith("PC answered") -> e
            e is java.net.SocketTimeoutException || e is java.net.ConnectException || e is java.net.NoRouteToHostException ->
                IOException("can't reach the PC at $base. Is lilith running with remote on, and is Tailscale connected on both?")
            e is java.net.UnknownHostException -> IOException("unknown address $base")
            else -> e
        }
    }

    companion object {
        val JSON = "application/json".toMediaType()
        fun normalize(a: String): String {
            var s = a.trim().removePrefix("http://").removePrefix("https://").trimEnd('/')
            if (s.isEmpty()) return ""
            if (!Regex(":\\d+$").containsMatchIn(s)) s += ":7478"
            return "http://$s"
        }
    }
}
