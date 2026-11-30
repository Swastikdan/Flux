package app.flux.tv.core

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

enum class AppMode { SERVER, ONLINE }

data class ServerSession(
    val address: String,
    val serverId: String,
    val token: String,
    val username: String,
)

/** App-private settings. The device token never leaves this sandbox. */
class Prefs(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("flux", Context.MODE_PRIVATE)

    var mode: AppMode?
        get() = prefs.getString("mode", null)?.let { runCatching { AppMode.valueOf(it) }.getOrNull() }
        set(value) = prefs.edit().putString("mode", value?.name).apply()

    var session: ServerSession?
        get() = prefs.getString("session", null)?.let { raw ->
            runCatching {
                val json = JSONObject(raw)
                ServerSession(
                    json.getString("address"),
                    json.getString("serverId"),
                    json.getString("token"),
                    json.optString("username"),
                )
            }.getOrNull()
        }
        set(value) {
            val raw = value?.let {
                JSONObject()
                    .put("address", it.address)
                    .put("serverId", it.serverId)
                    .put("token", it.token)
                    .put("username", it.username)
                    .toString()
            }
            prefs.edit().putString("session", raw).apply()
        }

    /** SHA-256 fingerprints of server certificates the owner chose to trust. */
    var pinnedCertificates: Set<String>
        get() = prefs.getStringSet("pins", emptySet()) ?: emptySet()
        set(value) = prefs.edit().putStringSet("pins", value).apply()
}
