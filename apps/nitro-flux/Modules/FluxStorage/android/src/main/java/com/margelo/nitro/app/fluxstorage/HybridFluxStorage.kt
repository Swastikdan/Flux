package com.margelo.nitro.app.fluxstorage

import android.app.Application
import android.content.Context

class HybridFluxStorage : HybridFluxStorageSpec() {
  companion object : HybridFluxStorageSpec.Companion {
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
      preferences.edit().putString(key, value).apply()
    }

    override fun remove(key: String) {
      preferences.edit().remove(key).apply()
    }
  }
}
