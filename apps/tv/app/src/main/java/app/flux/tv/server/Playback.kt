package app.flux.tv.server

import app.flux.tv.Flux
import app.flux.tv.core.ServerSession
import app.flux.tv.core.bool
import app.flux.tv.core.double
import app.flux.tv.core.int
import app.flux.tv.core.mapObjects
import app.flux.tv.core.obj
import app.flux.tv.core.str
import java.net.URLEncoder
import org.json.JSONObject

data class SubtitleTrack(val id: String, val url: String, val label: String, val language: String?, val isDefault: Boolean)

data class Chapter(val start: Double, val end: Double)

/** A skippable window from the server's skip markers ("intro" or "recap"). */
data class Segment(val kind: String, val start: Double, val end: Double, val autoSkip: Boolean = false)

data class PlayInfo(
    val fileId: Int,
    val itemId: Int?,
    val title: String,
    val subtitle: String?,
    val streamUrl: String,
    val resumeSeconds: Double,
    val duration: Double?,
    val subtitles: List<SubtitleTrack>,
    val chapters: List<Chapter>,
    val nextFileId: Int?,
    val previousFileId: Int?,
    val segments: List<Segment> = emptyList(),
)

object Playback {
    /** `?native=1` returns the untouched original; Media3 decodes it like mobile's ExoPlayer does. */
    suspend fun load(session: ServerSession, fileId: Int): PlayInfo {
        val json = ServerApi.get(session, "/api/play/$fileId?native=1")
        val id = json.int("fileId") ?: fileId
        val stream = json.obj("native")?.str("streamUrl") ?: "/api/stream/$id/original"
        val watch = json.obj("watch")
        val resume = watch?.takeIf { !it.bool("played") }?.double("position")?.takeIf { it >= 15 || (Flux.prefs.handoff && it > 0) } ?: 0.0
        val episodes = json.optJSONArray("episodes").mapObjects { it.int("fileId") }
        val index = episodes.indexOf(id)
        val season = json.int("seasonNumber")
        val episode = json.int("episodeNumber")
        val subtitle = listOfNotNull(
            season?.let { "S$it" },
            episode?.let { "E$it" },
            json.str("subtitle"),
        ).joinToString(" · ").ifEmpty { null }
        return PlayInfo(
            fileId = id,
            itemId = json.int("itemId"),
            title = json.str("title") ?: "",
            subtitle = subtitle,
            streamUrl = absolute(session, stream),
            resumeSeconds = resume,
            duration = json.double("duration"),
            subtitles = json.optJSONArray("tracks").mapObjects { track(session, id, it) },
            chapters = json.optJSONArray("chapters").mapObjects { c ->
                val start = c.double("start") ?: return@mapObjects null
                Chapter(start, c.double("end") ?: start)
            },
            nextFileId = json.obj("next")?.int("fileId") ?: json.int("nextFileId"),
            previousFileId = if (index > 0) episodes[index - 1] else null,
            segments = segments(session, id),
        )
    }

    /** Skip markers are optional (disabled on the server, or none found): failures mean none. */
    private suspend fun segments(session: ServerSession, fileId: Int): List<Segment> = runCatching {
        val json = ServerApi.get(session, "/api/skip-segments/$fileId")
        val behavior = json.optJSONObject("behavior")
        listOf("recap", "intro").mapNotNull { kind ->
            val window = json.obj(kind) ?: return@mapNotNull null
            val start = window.double("start") ?: return@mapNotNull null
            val end = window.double("end")?.takeIf { it > start + 1 } ?: return@mapNotNull null
            val autoSkip = behavior?.optJSONObject(kind)?.optBoolean("autoSkip") ?: false
            Segment(kind, start, end, autoSkip)
        }
    }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }.getOrDefault(emptyList())

    suspend fun reportSkipBehavior(session: ServerSession, fileId: Int, kind: String, action: String) {
        runCatching {
            val body = JSONObject().put("kind", kind).put("action", action)
            ServerApi.send(session, "POST", "/api/skip-segments/$fileId/behavior", body)
        }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }
    }

    /** Returns true when the server owner stopped this session. */
    suspend fun report(session: ServerSession, itemId: Int, position: Double, duration: Double?, paused: Boolean, played: Boolean): Boolean {
        val body = JSONObject()
            .put("itemId", itemId)
            .put("position", position)
            .put("paused", paused)
            .put("played", played)
        if (duration != null && duration > 0) body.put("duration", duration)
        return ServerApi.send(session, "POST", "/api/progress", body).bool("stop")
    }

    private fun track(session: ServerSession, fileId: Int, json: JSONObject): SubtitleTrack? {
        val track = json.str("track") ?: return null
        val language = json.str("language")
        return SubtitleTrack(
            id = "flux:$track",
            url = absolute(session, "/api/subtitles/$fileId/${URLEncoder.encode(track, "UTF-8").replace("+", "%20")}"),
            label = json.str("title")
                ?: language?.let { java.util.Locale.forLanguageTag(it).displayLanguage }?.ifEmpty { null }
                ?: "Subtitles",
            language = language,
            isDefault = json.bool("isDefault"),
        )
    }

    private fun absolute(session: ServerSession, path: String) =
        if (path.startsWith("http://") || path.startsWith("https://")) path else session.address + path
}
