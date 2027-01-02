package app.flux.tv.core

import android.content.Context
import android.content.SharedPreferences
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject

/** Online: TMDB + web player. Server: paired Flux Servers only. Hybrid: servers first, then online. */
enum class AppMode(val label: String) { ONLINE("Online"), SERVER("Flux Server"), HYBRID("Server + Online") }

data class ServerSession(
    val address: String,
    val serverId: String,
    val token: String,
    val username: String,
) {
    /** Short label for badges and pickers: the server's host name. */
    val name: String get() = address.toHttpUrlOrNull()?.host ?: address
}

/** App-private settings. Device tokens never leave this sandbox. */
class Prefs(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("flux", Context.MODE_PRIVATE)

    var handoff: Boolean
        get() = prefs.getBoolean("labs.handoff", false)
        set(value) = prefs.edit().putBoolean("labs.handoff", value).apply()

    var mode: AppMode?
        get() = prefs.getString("mode", null)?.let { runCatching { AppMode.valueOf(it) }.getOrNull() }
        set(value) = prefs.edit().putString("mode", value?.name).apply()

    /** Paired servers in the order they were added; the first wins ties. */
    var servers: List<ServerSession>
        get() {
            prefs.getString("servers", null)?.let { raw ->
                return runCatching {
                    val array = JSONArray(raw)
                    (0 until array.length()).map { decode(array.getJSONObject(it)) }
                }.getOrDefault(emptyList())
            }
            // One-time migration from the single-server build.
            return prefs.getString("session", null)
                ?.let { runCatching { listOf(decode(JSONObject(it))) }.getOrNull() }
                .orEmpty()
        }
        set(value) {
            val array = JSONArray()
            value.forEach { array.put(encode(it)) }
            prefs.edit().putString("servers", array.toString()).remove("session").apply()
        }

    /** SHA-256 fingerprints of server certificates the owner chose to trust. */
    var pinnedCertificates: Set<String>
        get() = prefs.getStringSet("pins", emptySet()) ?: emptySet()
        set(value) = prefs.edit().putStringSet("pins", value).apply()

    /** Preferred subtitle language for the server player; "" means subtitles off. */
    var subtitleLanguage: String?
        get() = prefs.getString("subtitleLanguage", null)
        set(value) = prefs.edit().putString("subtitleLanguage", value).apply()

    var audioLanguage: String?
        get() = prefs.getString("audioLanguage", null)
        set(value) = prefs.edit().putString("audioLanguage", value).apply()

    var lastUpdateCheck: Long
        get() = prefs.getLong("lastUpdateCheck", 0)
        set(value) = prefs.edit().putLong("lastUpdateCheck", value).apply()

    private fun decode(json: JSONObject) = ServerSession(
        json.getString("address"),
        json.getString("serverId"),
        json.getString("token"),
        json.optString("username"),
    )

    private fun encode(session: ServerSession) = JSONObject()
        .put("address", session.address)
        .put("serverId", session.serverId)
        .put("token", session.token)
        .put("username", session.username)
}
