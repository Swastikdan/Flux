package com.example.fluxnitro

import android.content.Intent
import com.margelo.nitro.app.fluxlibrary.HybridFluxLibrary
import com.margelo.nitroui.runtime.NitroActivity

class MainActivity : NitroActivity() {
  @Deprecated("Deprecated in Android")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    super.onActivityResult(requestCode, resultCode, data)
    HybridFluxLibrary.handleActivityResult(requestCode, resultCode, data)
  }
}
