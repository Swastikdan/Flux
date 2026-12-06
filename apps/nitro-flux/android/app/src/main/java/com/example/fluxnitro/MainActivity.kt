package com.example.fluxnitro

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.appcompat.app.AppCompatDelegate
import com.margelo.nitro.app.fluxstorage.HybridFluxStorage
import com.margelo.nitro.app.fluxlibrary.HybridFluxLibrary
import com.margelo.nitroui.runtime.NitroActivity

class MainActivity : NitroActivity() {
  override fun attachBaseContext(base: Context) {
    val theme = HybridFluxStorage.savedTheme()
    AppCompatDelegate.setDefaultNightMode(when (theme) {
      "dark" -> AppCompatDelegate.MODE_NIGHT_YES
      "light" -> AppCompatDelegate.MODE_NIGHT_NO
      else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
    })
    super.attachBaseContext(base)
    HybridFluxStorage.syncSystemTheme(theme)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    HybridFluxLibrary.installLan(applicationContext)
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      splashScreen.setOnExitAnimationListener { splash -> splash.remove() }
    }
  }

  @Deprecated("Deprecated in Android")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    HybridFluxLibrary.handleActivityResult(requestCode, resultCode, data)
  }
}
