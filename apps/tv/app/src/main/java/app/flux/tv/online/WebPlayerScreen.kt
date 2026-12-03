package app.flux.tv.online

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.os.Message
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import app.flux.tv.Flux
import app.flux.tv.model.PlayTarget
import app.flux.tv.ui.ErrorView

/** Receives forwarded Vidy events on a binder thread. */
class WebPlayerBridge(private val onMessage: (String) -> Unit) {
    @JavascriptInterface
    fun post(message: String) = onMessage(message)
}

/**
 * Online playback is the provider iframe in a WebView, same as mobile. Remote
 * media keys map to the keyboard shortcuts the web player understands.
 */
@SuppressLint("ViewConstructor")
private class TvWebView(context: Context) : WebView(context) {
    /** Back always leaves the player; the embedded page never sees it. */
    var onBack: () -> Unit = {}

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK || event.keyCode == KeyEvent.KEYCODE_ESCAPE) {
            if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) onBack()
            return true
        }
        if (event.action == KeyEvent.ACTION_DOWN && event.keyCode in RevealKeys) {
            evaluateJavascript(Vidy.REVEAL_CONTROLS, null)
        }
        val mapped = when (event.keyCode) {
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE -> KeyEvent.KEYCODE_SPACE
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> KeyEvent.KEYCODE_DPAD_RIGHT
            KeyEvent.KEYCODE_MEDIA_REWIND -> KeyEvent.KEYCODE_DPAD_LEFT
            else -> return super.dispatchKeyEvent(event)
        }
        return super.dispatchKeyEvent(KeyEvent(event.downTime, event.eventTime, event.action, mapped, event.repeatCount))
    }
}

private val RevealKeys = setOf(
    KeyEvent.KEYCODE_DPAD_UP,
    KeyEvent.KEYCODE_DPAD_DOWN,
    KeyEvent.KEYCODE_DPAD_LEFT,
    KeyEvent.KEYCODE_DPAD_RIGHT,
    KeyEvent.KEYCODE_DPAD_CENTER,
    KeyEvent.KEYCODE_ENTER,
)

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun WebPlayerScreen(target: PlayTarget.Online, onClose: () -> Unit) {
    val context = LocalContext.current
    var failed by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableStateOf(0) }
    val progress = Flux.onlineProgress
    val resume = remember(target) {
        progress.get(target.type, target.tmdbId, target.season, target.episode)
            ?.takeIf { !it.played && it.position >= 15 }?.position?.toInt() ?: 0
    }
    val lastSaved = remember { longArrayOf(0L) }
    val lastTick = remember { arrayOfNulls<Vidy.Tick>(1) }

    fun record(tick: Vidy.Tick, force: Boolean) {
        if (tick.tmdbId != target.tmdbId || tick.type != target.type) return
        lastTick[0] = tick
        val now = System.currentTimeMillis()
        if (!force && tick.event == "timeupdate" && now - lastSaved[0] < 5_000) return
        lastSaved[0] = now
        progress.record(
            OnlineEntry(
                type = tick.type,
                tmdbId = tick.tmdbId,
                season = if (tick.type == "tv") tick.season ?: target.season else null,
                episode = if (tick.type == "tv") tick.episode ?: target.episode else null,
                position = tick.currentTime,
                duration = tick.duration,
                updatedAt = now,
                title = target.title,
                poster = target.poster,
                backdrop = target.backdrop,
            ),
        )
    }

    BackHandler(onBack = onClose)

    val error = failed
    if (error != null) {
        ErrorView(error, onRetry = { failed = null; attempt++ })
        return
    }

    val webView = remember(attempt) {
        TvWebView(context).apply {
            // Compose hosts views as wrap-content; the page must get the full screen height.
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(Color.BLACK)
            this.onBack = onClose
            isFocusable = true
            isFocusableInTouchMode = true
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                setSupportMultipleWindows(true)
                javaScriptCanOpenWindowsAutomatically = false
                cacheMode = WebSettings.LOAD_DEFAULT
                allowFileAccess = false
                allowContentAccess = false
            }
            addJavascriptInterface(
                WebPlayerBridge { raw -> Vidy.parse(raw)?.let { tick -> post { record(tick, force = false) } } },
                "FluxBridge",
            )
            webChromeClient = object : WebChromeClient() {
                // Popup ads never open: deny every new window.
                override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?) = false
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame) return false
                    val host = request.url.host.orEmpty()
                    return host != "www.vidy.st" && host != "vidy.st"
                }

                override fun onPageFinished(view: WebView, url: String?) {
                    view.requestFocus()
                }

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
                    failed = "The video player stopped. Retry to reopen it."
                    return true
                }
            }
            loadDataWithBaseURL(Vidy.ORIGIN, Vidy.html(Vidy.url(target, resume, autoNext = true)), "text/html", "utf-8", null)
        }
    }

    DisposableEffect(webView) {
        val lifecycle = (context as ComponentActivity).lifecycle
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> webView.onPause()
                Lifecycle.Event.ON_RESUME -> webView.onResume()
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            lastTick[0]?.let { record(it, force = true) }
            // Free the renderer right away; low-RAM TVs cannot hold two.
            webView.stopLoading()
            webView.loadUrl("about:blank")
            webView.removeJavascriptInterface("FluxBridge")
            webView.destroy()
        }
    }

    Box(Modifier.fillMaxSize().background(androidx.compose.ui.graphics.Color.Black)) {
        AndroidView(factory = { webView }, modifier = Modifier.fillMaxSize())
    }
}
