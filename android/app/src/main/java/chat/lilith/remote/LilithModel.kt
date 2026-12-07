package chat.lilith.remote

import android.app.Application
import android.content.Context
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch

/** The phone's side of things: which PC to talk to, and her mood on the connect screen. Everything else is the PC's page. */
class LilithModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("lilith", Context.MODE_PRIVATE)

    var address by mutableStateOf(prefs.getString("address", "") ?: "")
        private set
    var token by mutableStateOf(prefs.getString("token", "") ?: "")
        private set
    val paired get() = address.isNotBlank() && token.isNotBlank()
    var status by mutableStateOf<String?>(null)
    var connecting by mutableStateOf(false)

    var speech by mutableStateOf(hello())
    var mood by mutableStateOf("calm")
    var moodUntil = 0L
    var lastAct = System.currentTimeMillis()
    fun say(kind: String) { HER[kind]?.let { speech = it.random() } }
    fun setMood(m: String, ms: Long = 4000) { mood = m; moodUntil = System.currentTimeMillis() + ms }

    /** try each address in turn (a QR code lists Tailscale first, then the home Wi-Fi) and keep the first that answers */
    fun pair(addresses: List<String>, tok: String, done: (Boolean) -> Unit) {
        val list = addresses.map { it.trim() }.filter { it.isNotEmpty() }
        if (list.isEmpty() || tok.isBlank()) return
        connecting = true; status = null
        viewModelScope.launch {
            var err: String? = null
            for (a in list) {
                try {
                    Api(a, tok.trim()).state()
                    address = a; token = tok.trim()
                    prefs.edit().putString("address", address).putString("token", token).apply()
                    connecting = false; setMood("happy"); say("paired")
                    return@launch done(true)
                } catch (e: Exception) { err = e.message }
            }
            status = err; connecting = false; setMood("worried", 3000); say("error")
            done(false)
        }
    }

    /** lilith://pair?a=100.64.1.2:7478,192.168.1.37:7478&t=abcd-efgh-... from the desktop's QR code */
    fun pairLink(uri: Uri, done: (Boolean) -> Unit): Boolean {
        if (uri.scheme != "lilith" || uri.host != "pair") return false
        val tok = uri.getQueryParameter("t") ?: return false
        pair(uri.getQueryParameter("a").orEmpty().split(','), tok, done)
        return true
    }
}

val HER = mapOf(
    "hello" to listOf("what fresh hell are we studying today?", "oh good, you're here. sit down.", "back again? fine. what's broken.", "snap it, send it, i'll explain it ♱"),
    "paired" to listOf("found your PC. we're in ♱", "connected. now i can haunt you anywhere ✧"),
    "error" to listOf("well, shit. something broke ☠", "can't find your PC. is it on? ☠"),
    "pat" to listOf("d-don't touch me… …okay one more", "hands off, creep ♡", "ugh, fine, you can pat me", "i'll bite. …do it again"),
    "idle" to listOf("you gonna type or just stare?", "tick tock, genius", "bored. entertain me.", "scan the code on your PC, genius"),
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
