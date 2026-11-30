package expo.modules.fluxlan

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

/** Installs [LanTrust] in `Application.onCreate`, before any HTTP client exists. */
class FluxLanPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        LanTrust.install(application)
      }
    })
}
