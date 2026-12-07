package chat.lilith.remote

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Checks a PC address and token against lilith's remote port (desktop/remote.mjs) before the app opens the page. */
class Api(address: String, private val token: String) {
    val base: String = normalize(address)

    private val client = OkHttpClient.Builder().connectTimeout(6, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).build()

    suspend fun state(): JSONObject = withContext(Dispatchers.IO) {
        if (base.isEmpty()) throw IOException("no address")
        try {
            client.newCall(Request.Builder().url("$base/api/state").header("Authorization", "Bearer $token").build()).execute().use { r ->
                val body = r.body?.string().orEmpty()
                if (!r.isSuccessful) {
                    val msg = runCatching { JSONObject(body).optString("error") }.getOrNull()
                    throw IOException(when (r.code) {
                        401 -> "wrong token. Scan the QR code again, or check it in lilith's settings on the PC"
                        429 -> msg ?: "too many wrong tokens, wait 10 minutes"
                        else -> msg?.takeIf { it.isNotBlank() } ?: "PC answered ${r.code}"
                    })
                }
                JSONObject(body)
            }
        } catch (e: IOException) { throw friendly(e) }
    }

    private fun friendly(e: IOException): IOException {
        val m = e.message.orEmpty()
        return when {
            m.startsWith("wrong token") || m.startsWith("too many") || m.startsWith("PC answered") -> e
            e is java.net.SocketTimeoutException || e is java.net.ConnectException || e is java.net.NoRouteToHostException ->
                IOException("can't reach the PC at $base. Is lilith running with the phone switched on, and is Tailscale on (on both) if you're away from home?")
            e is java.net.UnknownHostException -> IOException("unknown address $base")
            else -> e
        }
    }

    companion object {
        fun normalize(a: String): String {
            var s = a.trim().removePrefix("http://").removePrefix("https://").trimEnd('/')
            if (s.isEmpty()) return ""
            if (!Regex(":\\d+$").containsMatchIn(s)) s += ":7478"
            return "http://$s"
        }
    }
}
