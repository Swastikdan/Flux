package com.margelo.nitro.app.fluxstorage

import android.app.Application
import android.app.UiModeManager
import android.content.Context
import android.database.ContentObserver
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.callOnUI
import com.margelo.nitro.core.callSync
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

class HybridFluxStorage : HybridFluxStorageSpec() {
  companion object : HybridFluxStorageSpec.Companion {
    private const val SYNC_SESSION_KEY = "flux.sync.session.v1"
    private val secureKeys = setOf(SYNC_SESSION_KEY, "flux.download-account.v1")
    private const val PIN_KEY = "flux.family-pin.v1"
    private const val LOCKED_PIN = "!keystore-unavailable!"
    private const val LABS_KEY = "flux.labs.v1"
    private const val APPEARANCE_KEY = "flux.preferences.v1"
    private const val PENDING_PEBBLY_LINK_KEY = "flux.pebbly.link.v1"
    private const val PENDING_VIDEO_LINK_KEY = "flux.video.link.v1"

    var activityVisible = false
      set(value) {
        if (field == value) return
        field = value
        notifyMotionListener()
        activityListener?.callOnUI(value)
      }
    var previewHost: java.lang.ref.WeakReference<android.app.Activity>? = null
    var closePreview: (() -> Unit)? = null

    private data class PreviewPolicy(
      val blockedDomains: List<String>, val backIcon: String, val backLabel: String,
      val backSize: Int, val backInset: Int, val orientation: String,
      val backIconSize: Int, val backBackground: Int, val backBorder: Int,
      val backForeground: Int, val backIconPath: String, val mediaTitle: String
    )

    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    override fun openPreview(html: String, options: String, listener: Callback<(String) -> Unit>) {
      Handler(Looper.getMainLooper()).post {
        val host = previewHost?.get()
        if (host == null || host.isFinishing || host.isDestroyed || closePreview != null) {
          listener.callOnUI("error")
          return@post
        }
        fun colorOr(json: JSONObject, key: String, fallback: Int): Int =
          json.optString(key).takeIf { it.isNotBlank() }
            ?.let { runCatching { android.graphics.Color.parseColor(it) }.getOrNull() }
            ?: fallback
        // Only the signed app bundle supplies these values. Parse before allocating the WebView.
        val policy = runCatching {
          val json = JSONObject(options)
          val domains = json.getJSONArray("blockedDomains")
          PreviewPolicy(
            List(domains.length()) { domains.getString(it).lowercase() },
            json.getString("backIcon"), json.getString("backLabel"),
            json.getInt("backSize").coerceIn(48, 80), json.getInt("backInset").coerceIn(0, 48),
            json.optString("orientation"),
            json.optInt("backIconSize", 22).coerceIn(16, 36),
            colorOr(json, "backBackground", 0xFF2C2C2E.toInt()),
            colorOr(json, "backBorder", 0xFF3C3C3F.toInt()),
            colorOr(json, "backForeground", 0xFFFCFCFC.toInt()),
            json.optString("backIconPath"), json.optString("mediaTitle").take(200).ifBlank { "Flux" },
          )
        }.getOrNull()
        if (policy == null) {
          listener.callOnUI("error")
          return@post
        }
        val dialog = android.app.Dialog(host, android.R.style.Theme_Material_NoActionBar_Fullscreen)
        val root = android.widget.FrameLayout(host)
        val web = runCatching { android.webkit.WebView(host) }.getOrNull()
        if (web == null) {
          listener.callOnUI("error")
          return@post
        }
        val previousOrientation = host.requestedOrientation
        web.setBackgroundColor(android.graphics.Color.BLACK)
        web.settings.apply {
          javaScriptEnabled = true
          domStorageEnabled = true
          allowFileAccess = false
          allowContentAccess = false
          mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
          mediaPlaybackRequiresUserGesture = false
          setSupportMultipleWindows(true)
        }
        android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        web.webViewClient = object : android.webkit.WebViewClient() {
          override fun shouldInterceptRequest(
            view: android.webkit.WebView, request: android.webkit.WebResourceRequest
          ): android.webkit.WebResourceResponse? {
            val domain = request.url.host?.trimEnd('.')?.lowercase() ?: return null
            if (policy.blockedDomains.none { domain == it || domain.endsWith(".$it") }) return null
            return android.webkit.WebResourceResponse("text/plain", "UTF-8", byteArrayOf().inputStream())
          }

          override fun shouldOverrideUrlLoading(view: android.webkit.WebView, request: android.webkit.WebResourceRequest) =
            request.isForMainFrame || request.url.scheme != "https"
        }
        val playback = PreviewPlayback(host, policy.mediaTitle) { dialog.dismiss() }
        // The trusted top document publishes validated checkpoints, never expose a JS interface.
        web.webChromeClient = object : android.webkit.WebChromeClient() {
          override fun onReceivedTitle(view: android.webkit.WebView, title: String?) {
            if (dialog.isShowing && title != null && title.startsWith("flux:") && title.length < 256) {
              val event = title.substring(5)
              playback.update(event)
              listener.callOnUI(event)
            }
          }
        }
        root.setBackgroundColor(android.graphics.Color.BLACK)
        root.addView(web, android.widget.FrameLayout.LayoutParams(
          android.view.ViewGroup.LayoutParams.MATCH_PARENT,
          android.view.ViewGroup.LayoutParams.MATCH_PARENT
        ))
        val density = host.resources.displayMetrics.density
        val size = (policy.backSize * density).toInt()
        val gap = (policy.backInset * density).toInt()
        val iconPx = (policy.backIconSize * density).toInt()
        val circle = android.graphics.drawable.GradientDrawable().apply {
          shape = android.graphics.drawable.GradientDrawable.OVAL
          setColor(policy.backBackground)
          setStroke(maxOf(1, (0.5f * density).toInt()), policy.backBorder)
        }
        val arrowBitmap = policy.backIconPath.takeIf { it.isNotBlank() }?.let { data ->
          runCatching {
            val path = requireNotNull(androidx.core.graphics.PathParser.createPathFromPathData(data))
            val matrix = android.graphics.Matrix().apply {
              setScale(iconPx / 24f, iconPx / 24f)
            }
            path.transform(matrix)
            android.graphics.Bitmap.createBitmap(
              iconPx, iconPx, android.graphics.Bitmap.Config.ARGB_8888
            ).also { bmp ->
              val paint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
                color = policy.backForeground
                style = android.graphics.Paint.Style.FILL
              }
              android.graphics.Canvas(bmp).drawPath(path, paint)
            }
          }.getOrNull()
        }
        val close: android.view.View = if (arrowBitmap != null) {
          android.widget.ImageButton(host).apply {
            setImageBitmap(arrowBitmap)
            scaleType = android.widget.ImageView.ScaleType.CENTER
            contentDescription = policy.backLabel
            setPadding(0, 0, 0, 0)
            background = circle
            elevation = 0f
            setOnClickListener { dialog.dismiss() }
          }
        } else {
          android.widget.Button(host).apply {
            text = policy.backIcon
            textSize = 22f
            contentDescription = policy.backLabel
            setTextColor(policy.backForeground)
            setPadding(0, 0, 0, 0)
            gravity = android.view.Gravity.CENTER
            background = circle
            elevation = 0f
            setOnClickListener { dialog.dismiss() }
          }
        }
        root.addView(close, android.widget.FrameLayout.LayoutParams(
          size, size, android.view.Gravity.START or android.view.Gravity.TOP
        ).apply {
          marginStart = gap
          topMargin = gap
        })
        // Keep the WebView edge-to-edge full screen and only offset the native Back button clear of cutouts.
        dialog.window?.let { window ->
          window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.BLACK))
          androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
              layoutInDisplayCutoutMode =
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
                  android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                else
                  android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
          }
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
            window.isStatusBarContrastEnforced = false
          }
          @Suppress("DEPRECATION")
          window.statusBarColor = android.graphics.Color.TRANSPARENT
          @Suppress("DEPRECATION")
          window.navigationBarColor = android.graphics.Color.TRANSPARENT
        }
        androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
          val cutout = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.displayCutout())
          val params = close.layoutParams as android.widget.FrameLayout.LayoutParams
          params.marginStart = maxOf(cutout.left, gap)
          params.topMargin = maxOf(cutout.top, gap)
          close.layoutParams = params
          insets
        }
        dialog.setContentView(root)
        dialog.setOnDismissListener {
          playback.clear()
          closePreview = null
          host.requestedOrientation = previousOrientation
          web.stopLoading()
          root.removeView(web)
          web.destroy()
          listener.callOnUI("closed")
        }
        closePreview = { dialog.dismiss() }
        dialog.show()
        dialog.window?.let { window ->
          window.setLayout(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT,
            android.view.ViewGroup.LayoutParams.MATCH_PARENT
          )
          if (television) web.requestFocus()
          val controller = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
          controller.systemBarsBehavior =
            androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          controller.hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
        }
        androidx.core.view.ViewCompat.requestApplyInsets(root)
        host.requestedOrientation = when (policy.orientation) {
          "sensorLandscape" -> android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
          "system" -> previousOrientation
          else -> android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        web.loadDataWithBaseURL("https://flux.invalid/", html, "text/html", "UTF-8", null)
      }
    }

    override fun openWebURL(url: String) {
      val uri = android.net.Uri.parse(url)
      require(uri.scheme in listOf("https", "http") && !uri.host.isNullOrBlank())
      appContext.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, uri)
        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    override fun isForeground(): Boolean = activityVisible

    private val television by lazy {
      appContext.packageManager
        .getApplicationInfo(appContext.packageName, android.content.pm.PackageManager.GET_META_DATA)
        .metaData?.getBoolean("app.flux.television") == true
    }
    override fun isTelevision(): Boolean = television

    private var remoteListener: Callback<(String) -> Boolean>? = null
    override fun setRemoteListener(listener: Callback<(String) -> Boolean>?) { remoteListener = listener }
    fun remoteKey(key: String): Boolean = remoteListener?.callSync(key) ?: false

    var onCheckUiUpdate: (() -> Unit)? = null
    var onRestartForUpdate: ((Boolean) -> Unit)? = null
    var onConfirmUiUpdate: (() -> Unit)? = null
    var onUiReady: (() -> Unit)? = null
    private var updateListener: Callback<(String) -> Unit>? = null
    private var updateSnapshot = "{}"

    override fun checkUiUpdate() { onCheckUiUpdate?.invoke() }
    override fun restartForUpdate(automatic: Boolean) { onRestartForUpdate?.invoke(automatic) }
    override fun confirmUiUpdate() { onConfirmUiUpdate?.invoke() }
    override fun setUiUpdateListener(listener: Callback<(String) -> Unit>?) {
      updateListener = listener
      listener?.callOnUI(updateSnapshot)
      if (listener != null) onUiReady?.invoke()
    }

    fun publishUiUpdate(
      build: Int, checking: Boolean, ready: Boolean, apkVersion: String?,
      pending: Int, notice: String, restored: Boolean, details: JSONObject
    ) {
      updateSnapshot = details
        .put("build", build).put("apkVersion", apkVersion).put("pending", pending)
        .put("notice", notice).put("restored", restored)
        .put("checking", checking).put("ready", ready).toString()
      updateListener?.callOnUI(updateSnapshot)
    }

    private var activityListener: Callback<(Boolean) -> Unit>? = null

    override fun setActivityListener(listener: Callback<(Boolean) -> Unit>?) {
      activityListener = listener
      listener?.callOnUI(activityVisible)
    }

    private var motionListener: Callback<(Boolean) -> Unit>? = null
    private val motionObserver = object : ContentObserver(Handler(Looper.getMainLooper())) {
      override fun onChange(selfChange: Boolean) = notifyMotionListener()
    }

    private fun notifyMotionListener() {
      motionListener?.callOnUI(activityVisible && Settings.Global.getFloat(
        appContext.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f,
      ) > 0f)
    }

    override fun setMotionListener(listener: Callback<(Boolean) -> Unit>?) {
      val resolver = appContext.contentResolver
      if (motionListener != null) resolver.unregisterContentObserver(motionObserver)
      motionListener = listener
      if (listener != null) {
        resolver.registerContentObserver(
          Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE), false, motionObserver,
        )
        notifyMotionListener()
      }
    }

    // Resolve the same effective mode as AppProvider before the JS bundle starts.
    fun savedTheme(): String = runCatching {
      val labs = JSONObject(preferences.getString(LABS_KEY, "{}").orEmpty())
      if (labs.optJSONObject("enabled")?.opt("lightMode") != true) return@runCatching "dark"
      when (JSONObject(preferences.getString(APPEARANCE_KEY, "{}").orEmpty()).optString("theme")) {
        "light" -> "light"
        "system" -> "system"
        else -> "dark"
      }
    }.getOrDefault("dark")

    /** Hand-off from Pebbly's /connect-flux page; JS consumes and clears it. */
    fun savePendingPebblyLink(link: String) {
      write(PENDING_PEBBLY_LINK_KEY, link)
      if (activityVisible) activityListener?.callOnUI(true)
    }

    /** Hand-off from Android ACTION_VIEW video intents; JS consumes and clears it. */
    fun savePendingVideoLink(link: String) {
      write(PENDING_VIDEO_LINK_KEY, link)
      if (activityVisible) activityListener?.callOnUI(true)
    }

    @Volatile
    private var syncedTheme: String? = null

    fun syncSystemTheme(theme: String) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
      if (syncedTheme == theme) return
      syncedTheme = theme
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

    @Synchronized
    private fun syncKey(): SecretKey {
      val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      (store.getKey(SYNC_SESSION_KEY, null) as? SecretKey)?.let { return it }
      return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
        init(KeyGenParameterSpec.Builder(
          SYNC_SESSION_KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        ).setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .build())
        generateKey()
      }
    }

    private fun decrypt(value: String, purpose: String): String? {
      val dot = value.indexOf('.')
      if (dot <= 0 || dot >= value.length - 1) return null
      return runCatching {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
          init(Cipher.DECRYPT_MODE, syncKey(), GCMParameterSpec(128, Base64.decode(value.substring(0, dot), Base64.NO_WRAP)))
          if (purpose == PIN_KEY) updateAAD(PIN_KEY.toByteArray())
        }
        cipher.doFinal(Base64.decode(value.substring(dot + 1), Base64.NO_WRAP)).toString(Charsets.UTF_8)
      }.getOrNull()
    }

    private fun encrypt(value: String, purpose: String): String {
      val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(Cipher.ENCRYPT_MODE, syncKey())
        if (purpose == PIN_KEY) updateAAD(PIN_KEY.toByteArray())
      }
      val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
      val payload = Base64.encodeToString(cipher.doFinal(value.toByteArray()), Base64.NO_WRAP)
      return "$iv.$payload"
    }

    @Synchronized
    override fun read(key: String): String {
      val value = preferences.getString(key, "") ?: ""
      if (key in secureKeys) return decrypt(value, key).orEmpty()
      if (key != APPEARANCE_KEY || value.isEmpty()) return value
      val settings = runCatching { JSONObject(value) }.getOrNull() ?: return value
      if (settings.optBoolean("hasProtectedPin") || preferences.contains(PIN_KEY)) {
        val pin = decrypt(preferences.getString(PIN_KEY, "").orEmpty(), PIN_KEY)
        settings.put("familyPin", pin?.takeIf { it.isNotEmpty() } ?: LOCKED_PIN)
        settings.remove("hasProtectedPin")
        return settings.toString()
      }
      // Commit both fields together, keeping the legacy value if verification fails.
      if (settings.optString("familyPin").isNotEmpty()) runCatching { write(key, value) }
      return value
    }

    @Synchronized
    override fun write(key: String, value: String) {
      if (key in secureKeys) {
        check(preferences.edit().putString(key, encrypt(value, key)).commit()) { "Could not save the sync session." }
        return
      }
      val previousTheme = if (key == APPEARANCE_KEY || key == LABS_KEY) savedTheme() else null
      if (key == APPEARANCE_KEY) {
        val settings = JSONObject(value)
        val pin = settings.optString("familyPin")
        val editor = preferences.edit()
        if (pin == LOCKED_PIN) return
        if (pin.isNotEmpty()) {
          val encrypted = encrypt(pin, PIN_KEY)
          check(decrypt(encrypted, PIN_KEY) == pin) { "Could not verify the family PIN." }
          editor.putString(PIN_KEY, encrypted)
          settings.put("hasProtectedPin", true)
        } else {
          editor.remove(PIN_KEY)
          settings.remove("hasProtectedPin")
        }
        settings.remove("familyPin")
        check(editor.putString(key, settings.toString()).commit()) { "Could not save settings." }
      } else {
        preferences.edit().putString(key, value).apply()
      }
      if (previousTheme != null) {
        val nextTheme = savedTheme()
        if (nextTheme != previousTheme) syncSystemTheme(nextTheme)
      }
    }

    @Synchronized
    override fun remove(key: String) {
      if (key == APPEARANCE_KEY) {
        check(preferences.edit().remove(key).remove(PIN_KEY).commit())
        syncSystemTheme("dark")
        return
      }
      if (key in secureKeys) {
        check(preferences.edit().remove(key).commit()) { "Could not remove the sync session." }
      } else {
        preferences.edit().remove(key).apply()
        if (key == LABS_KEY) syncSystemTheme("dark")
      }
    }
  }
}
