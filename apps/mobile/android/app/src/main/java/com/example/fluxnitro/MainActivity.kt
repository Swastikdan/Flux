package com.example.fluxnitro

import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.os.Build
import android.os.Bundle
import androidx.appcompat.app.AppCompatDelegate
import com.margelo.nitro.app.fluxstorage.HybridFluxStorage
import com.margelo.nitro.app.fluxlibrary.HybridFluxLibrary
import com.margelo.nitro.app.fluxvideo.PictureInPictureHost
import com.margelo.nitroui.runtime.NitroActivity
import java.io.File

class MainActivity : NitroActivity(), PictureInPictureHost {
  override var onPlaybackUserLeaveHint: (() -> Unit)? = null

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
    // Local builds keep the same versionCode, so a JS bundle cached by a prior
    // install can outlive the native libraries it expects and stall the splash.
    // Copying the 1.2 MB release bundle again is cheaper than a broken launch.
    File(codeCacheDir, bundleAsset).delete()
    HybridFluxLibrary.installLan(applicationContext)
    super.onCreate(savedInstanceState)
    capturePebblyLink(intent)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      splashScreen.setOnExitAnimationListener { splash -> splash.remove() }
    }
  }

  override fun onStart() {
    HybridFluxStorage.activityVisible = true
    super.onStart()
  }

  override fun onStop() {
    HybridFluxStorage.activityVisible = false
    super.onStop()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    capturePebblyLink(intent)
  }

  /** `flux://pebbly?token=…` is left in storage for the JS hand-off poller. */
  private fun capturePebblyLink(intent: Intent?) {
    val uri = intent?.data ?: return
    if (uri.scheme != "flux" || uri.host != "pebbly") return
    HybridFluxStorage.savePendingPebblyLink(uri.toString())
  }

  @Deprecated("Deprecated in Android")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    HybridFluxLibrary.handleActivityResult(requestCode, resultCode, data)
  }
}
