package com.margelo.nitro.app.fluxwebview

import android.content.pm.ActivityInfo
import android.graphics.Color
import android.webkit.WebView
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

  override fun load(url: String) {
    webView.loadUrl(url)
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

  override fun dispose() {
    webView.stopLoading()
    webView.loadUrl("about:blank")
    webView.destroy()
  }

  companion object : HybridFluxWebViewSpec.Companion {
    override fun constructor(): HybridFluxWebView {
      val webView = WebView(AndroidHost.context)
      webView.setBackgroundColor(Color.BLACK)
      webView.settings.apply {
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
