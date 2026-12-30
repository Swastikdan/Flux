package com.example.fluxnitro

import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import androidx.appcompat.app.AppCompatDelegate
import com.margelo.nitro.app.fluxstorage.HybridFluxStorage
import com.margelo.nitro.app.fluxlibrary.HybridFluxLibrary
import com.margelo.nitro.app.fluxvideo.PlaybackHost
import com.margelo.nitroui.runtime.NitroActivity

class MainActivity : NitroActivity(), PlaybackHost {
  override var activeVideoViews = 0
  override var onPlaybackUserLeaveHint: (() -> Unit)? = null

  override var onVideoScale: ((Float) -> Unit)? = null
  private var pinching = false
  private val pinchDetector by lazy {
    ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
      override fun onScale(detector: ScaleGestureDetector): Boolean {
        onVideoScale?.invoke(detector.scaleFactor)
        return true
      }
    }).apply {
      isQuickScaleEnabled = false
      isStylusScaleEnabled = false
    }
  }

  private var lastInput = android.os.SystemClock.elapsedRealtime()
  private var touching = false

  override fun onUserInteraction() {
    super.onUserInteraction()
    lastInput = android.os.SystemClock.elapsedRealtime()
  }

  fun idleForUpdate() = !touching && !isInPictureInPictureMode &&
    android.os.SystemClock.elapsedRealtime() - lastInput >= 15_000L

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    touching = event.actionMasked != MotionEvent.ACTION_UP && event.actionMasked != MotionEvent.ACTION_CANCEL
    lastInput = android.os.SystemClock.elapsedRealtime()
    if (event.actionMasked == MotionEvent.ACTION_DOWN) pinching = false
    if (onVideoScale == null && !pinching) return super.dispatchTouchEvent(event)
    pinchDetector.onTouchEvent(event)
    // Cancel Nitro's single-finger tap, seek or speed boost as soon as a second finger lands.
    if (!pinching && event.actionMasked == MotionEvent.ACTION_POINTER_DOWN) {
      pinching = true
      val cancel = MotionEvent.obtain(event)
      cancel.action = MotionEvent.ACTION_CANCEL
      super.dispatchTouchEvent(cancel)
      cancel.recycle()
    }
    return pinching || super.dispatchTouchEvent(event)
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    onPlaybackUserLeaveHint?.invoke()
  }

  override fun attachBaseContext(base: Context) {
    // Flux is dark-only; never follow the system light theme.
    AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES)
    super.attachBaseContext(base)
    HybridFluxStorage.syncSystemTheme("dark")
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // A dismissed player task may leave a landscape request behind.
    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    HybridFluxLibrary.installLan(applicationContext)
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) captureIncomingIntent(intent)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      splashScreen.setOnExitAnimationListener { splash ->
        splash.iconView?.animate()?.cancel()
        splash.iconView?.rotation = 0f
        splash.remove()
      }
    }
  }

  override fun verifiedBundlePath(): String? = PhoneUpdates.start(this)

  fun restartForUpdate() {
    HybridFluxStorage.setActivityListener(null)
    HybridFluxStorage.setMotionListener(null)
    HybridFluxStorage.setUiUpdateListener(null)
    reloadBundle()
  }

  override fun onStart() {
    HybridFluxStorage.previewHost = java.lang.ref.WeakReference<android.app.Activity>(this)
    HybridFluxStorage.activityVisible = true
    super.onStart()
    PhoneUpdates.foreground(this)
  }

  override fun onStop() {
    HybridFluxStorage.closePreview?.invoke()
    HybridFluxStorage.previewHost = null
    PhoneUpdates.background(this)
    HybridFluxStorage.activityVisible = false
    super.onStop()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    captureIncomingIntent(intent)
  }

  /** Hand off `flux://pebbly` links and external `ACTION_VIEW` video URIs to JS. */
  private fun captureIncomingIntent(intent: Intent?) {
    val uri = intent?.data ?: return
    val scheme = uri.scheme?.lowercase() ?: return
    if (scheme == "flux" && uri.host == "pebbly") {
      HybridFluxStorage.savePendingPebblyLink(uri.toString())
      return
    }
    if (intent.action != Intent.ACTION_VIEW) return
    val valid = when (scheme) {
      "content", "file" -> true
      "http", "https" -> !uri.host.isNullOrBlank()
      else -> false
    }
    if (!valid) return
    if (scheme == "content") {
      runCatching {
        contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
    }
    HybridFluxStorage.savePendingVideoLink(uri.toString())
  }

  @Deprecated("Deprecated in Android")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    HybridFluxLibrary.handleActivityResult(requestCode, resultCode, data)
  }
}
