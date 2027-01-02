package com.example.fluxnitro

import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import androidx.activity.result.contract.ActivityResultContracts
import com.margelo.nitro.app.fluxlibrary.VideoAccessHost
import androidx.appcompat.app.AppCompatDelegate
import com.margelo.nitro.app.fluxstorage.HybridFluxStorage
import com.margelo.nitro.app.fluxlibrary.HybridFluxLibrary
import com.margelo.nitro.app.fluxvideo.PlaybackHost
import com.margelo.nitroui.runtime.NitroActivity

class MainActivity : NitroActivity(), PlaybackHost, VideoAccessHost {
  private val videoAccess = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
    HybridFluxLibrary.videoAccessResult()
  }

  override fun requestVideoPermissions(permissions: Array<String>) = videoAccess.launch(permissions)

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

  private val television get() = HybridFluxStorage.isTelevision()
  private var remoteFocus: RemoteFocus? = null

  override fun dispatchKeyEvent(event: KeyEvent): Boolean =
    remoteFocus?.onKey(event) == true || super.dispatchKeyEvent(event)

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
    val consumed = pinching || super.dispatchTouchEvent(event)
    if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
      pinching = false
    }
    return consumed
  }

  override fun onUserLeaveHint() {
    super.onUserLeaveHint()
    onPlaybackUserLeaveHint?.invoke()
  }

  override fun attachBaseContext(base: Context) {
    AppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES)
    super.attachBaseContext(base)
    // Android remembers this per app, so it also replaces a light choice made in an older version.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      getSystemService(UiModeManager::class.java).setApplicationNightMode(UiModeManager.MODE_NIGHT_YES)
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // A dismissed player task may leave a landscape request behind.
    if (!television) requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    HybridFluxLibrary.installLan(applicationContext)
    super.onCreate(savedInstanceState)
    if (television) remoteFocus = RemoteFocus(this)
    if (savedInstanceState == null) captureIncomingIntent(intent)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      splashScreen.setOnExitAnimationListener { splash ->
        splash.iconView?.animate()?.cancel()
        splash.iconView?.rotation = 0f
        splash.remove()
      }
    }
  }

  // The update channel carries phone builds only.
  override fun verifiedBundlePath(): String? = if (television) null else PhoneUpdates.start(this)

  private var wasBackgrounded = false
  private var updateOverlay: android.view.View? = null
  private var updateAnimators: List<android.animation.Animator> = emptyList()
  private var updateStartedAt = 0L
  private var updateDismissing = false
  private val updateHandler = android.os.Handler(android.os.Looper.getMainLooper())
  private val updateWatchdog = Runnable { dismissUpdateOverlay() }

  private fun dismissUpdateOverlay() {
    val overlay = updateOverlay ?: return
    if (updateDismissing) return
    updateDismissing = true
    updateHandler.removeCallbacks(updateWatchdog)
    HybridFluxStorage.onUiReady = null
    updateAnimators.forEach { it.cancel() }
    updateAnimators = emptyList()
    overlay.animate()
      .alpha(0f)
      .setDuration(260L)
      .setInterpolator(android.view.animation.DecelerateInterpolator())
      .withEndAction {
        (overlay.parent as? android.view.ViewGroup)?.removeView(overlay)
        if (updateOverlay === overlay) updateOverlay = null
        updateDismissing = false
      }
      .start()
  }

  private fun showUpdateOverlay(onReady: () -> Unit) {
    val decor = window?.decorView as? android.view.ViewGroup ?: run {
      onReady()
      return
    }
    if (updateOverlay != null) return
    val d = resources.displayMetrics.density
    val root = android.widget.FrameLayout(this).apply {
      setBackgroundColor(this@MainActivity.getColor(R.color.flux_canvas))
      alpha = 0f
      isClickable = true
      isFocusable = true
      elevation = 100f * d
    }
    val content = android.widget.LinearLayout(this).apply {
      orientation = android.widget.LinearLayout.VERTICAL
      gravity = android.view.Gravity.CENTER_HORIZONTAL
    }
    val markSize = (80 * d).toInt()
    val mark = android.widget.ImageView(this).apply {
      setImageResource(R.mipmap.ic_launcher)
      scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
      background = android.graphics.drawable.GradientDrawable().apply {
        cornerRadius = markSize * 0.25f
        setColor(this@MainActivity.getColor(R.color.flux_beta_icon_bg))
      }
      clipToOutline = true
    }
    content.addView(mark, android.widget.LinearLayout.LayoutParams(markSize, markSize))

    val trackWidth = (112 * d).toInt()
    val trackHeight = maxOf(2, (3 * d).toInt())
    val thumbWidth = (40 * d).toInt()
    val track = android.widget.FrameLayout(this).apply {
      background = android.graphics.drawable.GradientDrawable().apply {
        cornerRadius = trackHeight / 2f
        setColor(this@MainActivity.getColor(R.color.flux_tonal))
      }
      clipToOutline = true
    }
    val thumb = android.view.View(this).apply {
      background = android.graphics.drawable.GradientDrawable().apply {
        cornerRadius = trackHeight / 2f
        setColor(this@MainActivity.getColor(R.color.flux_ink))
      }
    }
    track.addView(thumb, android.widget.FrameLayout.LayoutParams(thumbWidth, trackHeight))
    content.addView(track, android.widget.LinearLayout.LayoutParams(trackWidth, trackHeight).apply {
      topMargin = (20 * d).toInt()
    })

    val label = android.widget.TextView(this).apply {
      text = "Updating Flux"
      textSize = 13f
      letterSpacing = 0.02f
      setTextColor(this@MainActivity.getColor(R.color.flux_muted))
    }
    content.addView(label, android.widget.LinearLayout.LayoutParams(
      android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
      android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
    ).apply {
      topMargin = (14 * d).toInt()
    })

    root.addView(content, android.widget.FrameLayout.LayoutParams(
      android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
      android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
      android.view.Gravity.CENTER,
    ))
    decor.addView(root, android.view.ViewGroup.LayoutParams(
      android.view.ViewGroup.LayoutParams.MATCH_PARENT,
      android.view.ViewGroup.LayoutParams.MATCH_PARENT,
    ))
    updateOverlay = root
    updateDismissing = false
    updateStartedAt = android.os.SystemClock.elapsedRealtime()

    val pulseX = android.animation.ObjectAnimator.ofFloat(mark, android.view.View.SCALE_X, 0.94f, 1.04f).apply {
      duration = 950L
      repeatCount = android.animation.ValueAnimator.INFINITE
      repeatMode = android.animation.ValueAnimator.REVERSE
      interpolator = android.view.animation.AccelerateDecelerateInterpolator()
    }
    val pulseY = android.animation.ObjectAnimator.ofFloat(mark, android.view.View.SCALE_Y, 0.94f, 1.04f).apply {
      duration = 950L
      repeatCount = android.animation.ValueAnimator.INFINITE
      repeatMode = android.animation.ValueAnimator.REVERSE
      interpolator = android.view.animation.AccelerateDecelerateInterpolator()
    }
    val travel = (trackWidth - thumbWidth).toFloat()
    val slide = android.animation.ValueAnimator.ofFloat(-thumbWidth * 0.4f, travel + thumbWidth * 0.4f).apply {
      duration = 900L
      repeatCount = android.animation.ValueAnimator.INFINITE
      interpolator = android.view.animation.AccelerateDecelerateInterpolator()
      addUpdateListener { thumb.translationX = it.animatedValue as Float }
    }
    updateAnimators = listOf(pulseX, pulseY, slide)
    updateAnimators.forEach { it.start() }

    root.animate()
      .alpha(1f)
      .setDuration(180L)
      .setInterpolator(android.view.animation.DecelerateInterpolator())
      .withEndAction { onReady() }
      .start()
  }

  fun restartForUpdate() {
    if (updateOverlay != null || isFinishing || isDestroyed) return
    showUpdateOverlay {
      HybridFluxStorage.write("flux.ota.reloading.v1", "1")
      HybridFluxStorage.onUiReady = {
        updateHandler.post {
          val elapsed = android.os.SystemClock.elapsedRealtime() - updateStartedAt
          val wait = maxOf(140L, 680L - elapsed)
          updateHandler.postDelayed({ dismissUpdateOverlay() }, wait)
        }
      }
      updateHandler.postDelayed(updateWatchdog, 2600L)
      HybridFluxStorage.setActivityListener(null)
      HybridFluxStorage.setMotionListener(null)
      HybridFluxStorage.setUiUpdateListener(null)
      reloadBundle()
    }
  }

  override fun onStart() {
    HybridFluxStorage.previewHost = java.lang.ref.WeakReference<android.app.Activity>(this)
    HybridFluxStorage.activityVisible = true
    super.onStart()
    val reopened = wasBackgrounded
    wasBackgrounded = false
    if (!television) PhoneUpdates.foreground(this, reopened)
  }

  override fun onStop() {
    wasBackgrounded = true
    HybridFluxStorage.closePreview?.invoke()
    HybridFluxStorage.previewHost = null
    if (!television) PhoneUpdates.background(this)
    HybridFluxStorage.activityVisible = false
    super.onStop()
  }

  override fun onDestroy() {
    updateHandler.removeCallbacksAndMessages(null)
    HybridFluxStorage.onUiReady = null
    updateAnimators.forEach { it.cancel() }
    updateAnimators = emptyList()
    updateOverlay?.let { (it.parent as? android.view.ViewGroup)?.removeView(it) }
    updateOverlay = null
    super.onDestroy()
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
