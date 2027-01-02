package app.flux.tv.ui.screens

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.server.FoundServer
import app.flux.tv.server.PlayInfo
import app.flux.tv.server.discoverServers
import app.flux.tv.ui.PillButton
import com.margelo.nitro.app.fluxvideo.digestHex
import com.margelo.nitro.app.fluxvideo.pairingCode
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.UUID
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager
import kotlinx.coroutines.*
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray

// Discovery is untrusted. Scope credentials to one certificate, never the device name or IP.
private class Phone(context: Context, val source: FoundServer) {
    private val pin = requireNotNull(source.serverId)
    private val prefs = context.getSharedPreferences("phone-tokens", Context.MODE_PRIVATE)
    private val token = prefs.getString(pin, null) ?: UUID.randomUUID().toString()
    val code = pairingCode(pin, token)
    private val trust = object : X509TrustManager {
        override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
        override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
            throw CertificateException()
        }
        override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
            if (chain.isEmpty() || digestHex(chain.first().encoded) != pin) throw CertificateException()
        }
    }
    private val ssl = SSLContext.getInstance("TLS").apply { init(null, arrayOf<TrustManager>(trust), null) }
    val client = OkHttpClient.Builder()
        .sslSocketFactory(ssl.socketFactory, trust)
        .hostnameVerifier { _, session -> digestHex(session.peerCertificates.first().encoded) == pin }
        .followRedirects(false)
        .addInterceptor { chain ->
            val request = chain.request()
            check(request.url.isHttps && request.url.toString().startsWith(source.address + "/"))
            chain.proceed(request.newBuilder().header("Authorization", "Bearer $token").build())
        }.build()

    suspend fun library(): List<String>? = withContext(Dispatchers.IO) {
        val request = Request.Builder().url(source.address + "/library").build()
        client.newCall(request).execute().use { response ->
            if (response.code == 202) return@withContext null
            check(response.code == 200)
            val body = response.body.source()
            check(!body.request(8L * 1024 * 1024))
            val array = JSONArray(body.readUtf8())
            prefs.edit().putString(pin, token).apply()
            List(array.length()) { array.getString(it) }
        }
    }
}

@Composable
internal fun NearbyPhones(close: () -> Unit) {
    val context = LocalContext.current
    var phone by remember { mutableStateOf<Phone?>(null) }
    val current = phone
    val found by produceState(emptyList<FoundServer>(), current) {
        if (current == null) discoverServers(context, "_fluxphone._tcp").collect { list ->
            value = list.filter { it.serverId?.matches(Regex("[0-9a-f]{64}")) == true }
        }
    }
    var titles by remember(current) { mutableStateOf(emptyList<String>()) }
    var status by remember(current) { mutableStateOf("Connecting…") }
    var playing by remember(current) { mutableStateOf<Int?>(null) }
    fun back() { if (current == null) close() else phone = null }
    BackHandler { back() }
    LaunchedEffect(current) {
        if (current == null) return@LaunchedEffect
        try {
            repeat(45) {
                val videos = current.library()
                if (videos != null) {
                    titles = videos
                    status = if (videos.size == 1) "1 video" else "${videos.size} videos"
                    return@LaunchedEffect
                }
                status = "Open Flux → Settings → Labs on your phone and approve code ${current.code}."
                delay(2000)
            }
            status = "Pairing expired. Go back and select your phone again."
        } catch (cancel: CancellationException) { throw cancel }
        catch (_: Exception) { status = "Could not connect. Make sure Share with TV is on, then try again." }
    }
    val index = playing
    if (index != null && current != null) {
        val info = PlayInfo(index, null, titles[index], current.source.name,
            "${current.source.address}/video/$index", 0.0, null, emptyList(), emptyList(), null, null)
        VideoPlayer(null, info, { playing = null }, {}, current.client)
        return
    }
    val focus = remember { FocusRequester() }
    Column(Modifier.fillMaxSize().padding(horizontal = 94.dp, vertical = 36.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text(current?.source?.name ?: "Nearby phones", style = MaterialTheme.typography.headlineMedium)
        Text(if (current == null) "Connect your phone to the same Wi-Fi, then turn on Share with TV in Flux → Settings → Labs." else status)
        PillButton(null, "Back", { back() }, modifier = Modifier.focusRequester(focus))
        LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(8.dp)) {
            if (current == null) {
                items(found.size) { i ->
                    val device = found[i]
                    PillButton(null, device.name, { phone = Phone(context, device) })
                }
            } else {
                items(titles.size) { i -> PillButton(null, titles[i], { playing = i }) }
            }
        }
    }
    LaunchedEffect(current) { focus.requestFocus() }
}
