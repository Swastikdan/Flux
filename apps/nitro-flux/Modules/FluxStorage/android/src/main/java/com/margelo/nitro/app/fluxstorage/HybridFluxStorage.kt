package com.margelo.nitro.app.fluxstorage

import android.app.Application
import android.app.UiModeManager
import android.content.Context
import android.os.Build
import org.json.JSONObject

class HybridFluxStorage : HybridFluxStorageSpec() {
  companion object : HybridFluxStorageSpec.Companion {
    private const val APPEARANCE_KEY = "flux.preferences.v1"

    private fun theme(raw: String): String =
      runCatching { JSONObject(raw).optString("theme") }.getOrDefault("")

    fun savedTheme(): String = theme(read(APPEARANCE_KEY))

    fun syncSystemTheme(theme: String) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
      val mode = when (theme) {
        "dark" -> UiModeManager.MODE_NIGHT_YES
        "light" -> UiModeManager.MODE_NIGHT_NO
        else -> UiModeManager.MODE_NIGHT_AUTO
      }
      appContext.getSystemService(UiModeManager::class.java).setApplicationNightMode(mode)
    }

    /** Application context without an Activity dependency. */
    private val appContext: Context by lazy {
      Class.forName("android.app.ActivityThread")
        .getMethod("currentApplication")
        .invoke(null) as Application
    }

    private val preferences
      get() = appContext.getSharedPreferences("flux.preferences", Context.MODE_PRIVATE)

    override fun read(key: String): String = preferences.getString(key, "") ?: ""

    override fun write(key: String, value: String) {
      val previousTheme = if (key == APPEARANCE_KEY) savedTheme() else null
      preferences.edit().putString(key, value).apply()
      if (previousTheme != null) {
        val nextTheme = theme(value)
        if (nextTheme != previousTheme) syncSystemTheme(nextTheme)
      }
    }

    override fun remove(key: String) {
      preferences.edit().remove(key).apply()
    }
  }
}
