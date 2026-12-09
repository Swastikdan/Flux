package com.margelo.nitro.app.fluxwebview

import android.content.pm.ActivityInfo
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.margelo.nitro.renderer.AndroidHost
import com.margelo.nitro.renderer.NativeView
import com.margelo.nitro.renderer.ViewOperations
import com.margelo.nitro.renderer.ViewState

class HybridFluxWebView
private constructor(
  private val webView: WebView,
  override val nativeState: ViewState,
) : HybridFluxWebViewSpec(), NativeView, ViewOperations by nativeState {
  init {
    nativeState.bind(this)
  }

  private var port: WebMessagePort? = null
  private var rendererGone = false
  private var released = false

  override fun load(html: String, url: String, onEvent: Callback<(String) -> Unit>) {
    port?.close()
    port = null
    val origin = "https://beta.cno.to"
    webView.webViewClient = object : WebViewClient() {
      override fun onPageFinished(view: WebView, finishedUrl: String) {
        if (finishedUrl.trimEnd('/') != origin || port != null) return
        val channel = view.createWebMessageChannel()
        port = channel[0]
        channel[0].setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
          override fun onMessage(port: WebMessagePort, message: WebMessage) {
            message.data?.let { onEvent.callOnUI(it) }
          }
        })
        view.postWebMessage(WebMessage("fluxPlayback", arrayOf(channel[1])), Uri.parse(origin))
      }

      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
        request.isForMainFrame || (request.url.scheme != "https" && request.url.scheme != "about")

      override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame || request.url.toString() == url) onEvent.callOnUI("load-error")
      }

      override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
        if (request.isForMainFrame || request.url.toString() == url) onEvent.callOnUI("load-error")
      }

      override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        rendererGone = true
        onEvent.callOnUI("load-error")
        return true
      }
    }
    webView.loadDataWithBaseURL(origin, html, "text/html", "UTF-8", origin)
  }

  override fun setFullscreen(landscape: Boolean) {
    val activity = AndroidHost.activity
    activity.requestedOrientation = if (landscape) {
      ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    } else {
      ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }
    val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
    if (landscape) {
      controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      controller.hide(WindowInsetsCompat.Type.systemBars())
    } else {
      controller.show(WindowInsetsCompat.Type.systemBars())
    }
  }

  override fun releasePlayback() {
    if (released) return
    released = true
    port?.close()
    port = null
    if (!rendererGone) {
      webView.webViewClient = WebViewClient()
      webView.stopLoading()
      webView.loadUrl("about:blank")
    }
    val handler = Handler(Looper.getMainLooper())
    if (webView.isAttachedToWindow) {
      webView.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(view: View) = Unit
        override fun onViewDetachedFromWindow(view: View) {
          view.removeOnAttachStateChangeListener(this)
          handler.post { webView.destroy() }
        }
      })
    } else {
      handler.post { webView.destroy() }
    }
  }

  companion object : HybridFluxWebViewSpec.Companion {
    override fun constructor(): HybridFluxWebView {
      val webView = WebView(AndroidHost.context)
      // Nitro supplies the exact frame. The default WRAP_CONTENT height gives
      // Chromium a zero-height viewport when the iframe sizes to the viewport.
      webView.layoutParams = ViewGroup.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.MATCH_PARENT,
      )
      webView.webChromeClient = WebChromeClient()
      webView.overScrollMode = WebView.OVER_SCROLL_NEVER
      webView.setBackgroundColor(Color.BLACK)
      CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
      webView.settings.apply {
        setSupportMultipleWindows(true)
        javaScriptEnabled = true
        domStorageEnabled = true
        mediaPlaybackRequiresUserGesture = false
        loadWithOverviewMode = true
        useWideViewPort = true
      }
      return HybridFluxWebView(webView, ViewState(webView))
    }
  }
}
