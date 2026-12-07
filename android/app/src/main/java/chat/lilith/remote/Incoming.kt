package chat.lilith.remote

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.IntentCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference

/** What other apps hand lilith: a pairing link from the desktop's QR code, or things shared into a new chat. */
object Incoming {
    var link by mutableStateOf<Uri?>(null)
    /** bumps when there's a share waiting, so the page is asked to take it */
    var shares by mutableIntStateOf(0)
        private set
    private val waiting = AtomicReference<String?>(null)
    var note by mutableStateOf<String?>(null)

    /** the page takes the share once (window.lilithTakeShared → LilithAndroid.takeShared) */
    fun take(): String? = waiting.getAndSet(null)

    private const val MAX_FILE = 20 * 1024 * 1024
    private const val MAX_FILES = 6

    fun handle(ctx: Context, intent: Intent?) {
        intent ?: return
        when (intent.action) {
            Intent.ACTION_VIEW -> intent.data?.let { link = it }
            Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE -> {
                val uris = if (intent.action == Intent.ACTION_SEND_MULTIPLE) IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
                else listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
                val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
                // read now: the permission to open a shared file only lasts while the share is being delivered
                Thread {
                    val files = JSONArray()
                    var skipped = 0
                    for (u in uris.take(MAX_FILES)) {
                        runCatching {
                            val type = ctx.contentResolver.getType(u) ?: intent.type ?: "application/octet-stream"
                            val name = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                                if (c.moveToFirst()) c.getString(0) else null
                            } ?: u.lastPathSegment ?: "shared"
                            val bytes = ctx.contentResolver.openInputStream(u)!!.use { it.readBytes() }
                            if (bytes.size > MAX_FILE) { skipped++; return@runCatching }
                            files.put(JSONObject().put("name", name).put("type", type).put("b64", Base64.encodeToString(bytes, Base64.NO_WRAP)))
                        }.onFailure { skipped++ }
                    }
                    if (uris.size > MAX_FILES) skipped += uris.size - MAX_FILES
                    if (files.length() == 0 && text.isBlank()) { note = "couldn't read what was shared"; return@Thread }
                    waiting.set(JSONObject().put("files", files).put("text", text).toString())
                    if (skipped > 0) note = "skipped $skipped file${if (skipped == 1) "" else "s"} (too big, or more than $MAX_FILES)"
                    shares++
                }.start()
            }
        }
    }
}
