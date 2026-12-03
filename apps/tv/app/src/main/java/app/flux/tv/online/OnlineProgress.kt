package app.flux.tv.online

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject

data class OnlineEntry(
    val type: String,
    val tmdbId: Int,
    val season: Int?,
    val episode: Int?,
    val position: Double,
    val duration: Double,
    val updatedAt: Long,
    val title: String,
    val poster: String?,
    val backdrop: String?,
) {
    val played get() = duration > 0 && position >= duration * 0.95
    val fraction get() = if (duration > 0) (position / duration).toFloat().coerceIn(0f, 1f) else 0f
}

/** A title saved to the on-device My List. */
data class SavedTitle(val type: String, val tmdbId: Int, val title: String, val year: Int?, val poster: String?, val backdrop: String?)

/** On-device resume points for online playback (the provider has no account). */
class OnlineProgress(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("flux-online", Context.MODE_PRIVATE)
    private var entries: MutableMap<String, OnlineEntry> = load()

    @Synchronized
    fun record(entry: OnlineEntry) {
        entries[key(entry.type, entry.tmdbId, entry.season, entry.episode)] = entry
        if (entries.size > MAX) {
            entries.values.sortedBy { it.updatedAt }.take(entries.size - MAX).forEach { stale ->
                entries.remove(key(stale.type, stale.tmdbId, stale.season, stale.episode))
            }
        }
        save()
    }

    @Synchronized
    fun get(type: String, tmdbId: Int, season: Int?, episode: Int?) = entries[key(type, tmdbId, season, episode)]

    /** Latest entry per title, newest first. */
    @Synchronized
    fun latestByTitle(): List<OnlineEntry> =
        entries.values.groupBy { "${it.type}:${it.tmdbId}" }
            .map { (_, list) -> list.maxBy { it.updatedAt } }
            .sortedByDescending { it.updatedAt }

    @Synchronized
    fun latest(type: String, tmdbId: Int) =
        entries.values.filter { it.type == type && it.tmdbId == tmdbId }.maxByOrNull { it.updatedAt }

    @Synchronized
    fun remove(type: String, tmdbId: Int, season: Int?, episode: Int?) {
        entries.remove(key(type, tmdbId, season, episode))
        save()
    }

    @Synchronized
    fun watchlist(): List<SavedTitle> = list.values.reversed()

    @Synchronized
    fun inWatchlist(type: String, tmdbId: Int) = "$type:$tmdbId" in list

    @Synchronized
    fun setWatchlist(type: String, tmdbId: Int, card: app.flux.tv.model.Card?) {
        val id = "$type:$tmdbId"
        if (card == null) list.remove(id)
        else list[id] = SavedTitle(type, tmdbId, card.title, card.year, card.poster, card.backdrop)
        val array = org.json.JSONArray()
        list.values.forEach {
            array.put(
                JSONObject().put("type", it.type).put("tmdbId", it.tmdbId).put("title", it.title)
                    .put("year", it.year ?: 0).put("poster", it.poster ?: "").put("backdrop", it.backdrop ?: ""),
            )
        }
        prefs.edit().putString("watchlist", array.toString()).apply()
    }

    private val list: LinkedHashMap<String, SavedTitle> = LinkedHashMap<String, SavedTitle>().also { out ->
        runCatching {
            val array = org.json.JSONArray(prefs.getString("watchlist", null) ?: return@runCatching)
            for (i in 0 until array.length()) {
                val e = array.getJSONObject(i)
                val saved = SavedTitle(
                    e.getString("type"), e.getInt("tmdbId"), e.optString("title"),
                    e.optInt("year").takeIf { it > 0 },
                    e.optString("poster").ifEmpty { null }, e.optString("backdrop").ifEmpty { null },
                )
                out["${saved.type}:${saved.tmdbId}"] = saved
            }
        }
    }

    private fun key(type: String, id: Int, season: Int?, episode: Int?) = "$type:$id:${season ?: 0}:${episode ?: 0}"

    private fun load(): MutableMap<String, OnlineEntry> {
        val raw = prefs.getString("entries", null) ?: return LinkedHashMap()
        return runCatching {
            val json = JSONObject(raw)
            val out = LinkedHashMap<String, OnlineEntry>()
            json.keys().forEach { k ->
                val e = json.getJSONObject(k)
                out[k] = OnlineEntry(
                    type = e.getString("type"),
                    tmdbId = e.getInt("tmdbId"),
                    season = e.optInt("season").takeIf { it > 0 },
                    episode = e.optInt("episode").takeIf { it > 0 },
                    position = e.optDouble("position", 0.0),
                    duration = e.optDouble("duration", 0.0),
                    updatedAt = e.optLong("updatedAt"),
                    title = e.optString("title"),
                    poster = e.optString("poster").ifEmpty { null },
                    backdrop = e.optString("backdrop").ifEmpty { null },
                )
            }
            out
        }.getOrElse { LinkedHashMap() }
    }

    private fun save() {
        val json = JSONObject()
        entries.forEach { (k, e) ->
            json.put(
                k,
                JSONObject()
                    .put("type", e.type).put("tmdbId", e.tmdbId)
                    .put("season", e.season ?: 0).put("episode", e.episode ?: 0)
                    .put("position", e.position).put("duration", e.duration)
                    .put("updatedAt", e.updatedAt).put("title", e.title)
                    .put("poster", e.poster ?: "").put("backdrop", e.backdrop ?: ""),
            )
        }
        prefs.edit().putString("entries", json.toString()).apply()
    }

    companion object {
        private const val MAX = 200
    }
}
