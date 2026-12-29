package app.flux.tv.server

import app.flux.tv.core.Device
import app.flux.tv.core.ServerSession
import app.flux.tv.core.bool
import app.flux.tv.core.double
import app.flux.tv.core.int
import app.flux.tv.core.mapObjects
import app.flux.tv.core.obj
import app.flux.tv.core.str
import app.flux.tv.model.Card
import app.flux.tv.model.Catalog
import app.flux.tv.model.Detail
import app.flux.tv.model.Home
import app.flux.tv.model.Kind
import app.flux.tv.model.PlayAction
import app.flux.tv.model.PlayTarget
import app.flux.tv.model.Ref
import app.flux.tv.model.Row
import app.flux.tv.model.RowIcon
import app.flux.tv.model.Season
import app.flux.tv.model.Sort
import app.flux.tv.model.metaLine
import app.flux.tv.model.playLabel
import java.net.URLEncoder
import org.json.JSONObject

class ServerCatalog(val session: ServerSession) : Catalog {
    /** Episodes of the last few opened series, keyed by detail card key. */
    private val episodeCache = object : LinkedHashMap<String, List<Card>>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<Card>>?) = size > 4
    }

    override val sorts = listOf(
        Sort("A–Z", "name"),
        Sort("Recently added", "added"),
        Sort("Newest", "year"),
        Sort("Top rated", "rating"),
    )

    override suspend fun home(): Home {
        val body = ServerApi.get(session, "/api/home")
        val rows = body.optJSONArray("rows").mapObjects { row ->
            val key = row.str("key").orEmpty()
            val items = row.optJSONArray("items").mapObjects(::card)
            if (items.isEmpty()) null
            else Row(
                title = row.str("title").orEmpty(),
                items = items,
                wide = key == "continue" || key == "next",
                icon = when {
                    key == "continue" || key == "next" -> RowIcon.CONTINUE
                    key.startsWith("recent") -> RowIcon.RECENT
                    else -> RowIcon.NONE
                },
            )
        }
        return Home(body.obj("featured")?.let(::card), rows)
    }

    /** Only the current account’s latest playable item, including very short starts. */
    suspend fun handoff(): Card? {
        val latest = ServerApi.get(session, "/api/history?limit=1")
            .optJSONArray("items")?.optJSONObject(0) ?: return null
        return card(latest)?.takeIf {
            val ref = it.ref as? Ref.Server
            ref?.fileId != null && it.progress != null && it.progress < 0.95f
        }
    }

    override suspend fun browse(kind: Kind, sort: Sort, page: Int): List<Card> {
        val type = if (kind == Kind.SERIES) "series" else "movie"
        return ServerApi.get(session, "/api/items?kind=$type&sort=${sort.value}&limit=$PAGE&offset=${page * PAGE}")
            .optJSONArray("items").mapObjects(::card)
    }

    override suspend fun search(query: String): List<Card> {
        val body = ServerApi.get(session, "/api/search?q=${URLEncoder.encode(query, "UTF-8")}")
        return body.optJSONArray("titles").mapObjects(::card) + body.optJSONArray("episodes").mapObjects(::card)
    }

    override suspend fun detail(card: Card): Detail {
        val ref = card.ref as Ref.Server
        val id = if (card.kind == Kind.EPISODE) ref.parentPublicId ?: ref.id else ref.publicId ?: ref.id
        val body = ServerApi.get(session, "/api/items/${URLEncoder.encode(id.toString(), "UTF-8")}")
        val meta = body.obj("metadata")
        val base = card(body.getJSONObject("item")) ?: throw ServerError("This title is not available.")
        val item = base.copy(
            overview = meta?.str("overview") ?: base.overview,
            runtime = meta?.int("runtime") ?: base.runtime,
            certification = meta?.str("certification") ?: base.certification,
            logo = sized(body.str("logo"), 600) ?: base.logo,
        )
        val itemRef = item.ref as Ref.Server
        val episodes = body.optJSONArray("episodes").mapObjects(::card)
        synchronized(episodeCache) { episodeCache[item.key] = episodes }
        val seasons = body.optJSONArray("seasons").mapObjects { season ->
            season.int("number")?.let { Season(it, season.str("name") ?: "Season $it") }
        }
        val itemJson = body.getJSONObject("item")
        val watch = itemJson.obj("watch")
        val play = when (item.kind) {
            Kind.SERIES -> {
                val next = itemRef.playFileId?.let { id -> episodes.firstOrNull { (it.ref as Ref.Server).fileId == id } }
                    ?: episodes.firstOrNull { !it.played } ?: episodes.firstOrNull()
                val fileId = itemRef.playFileId ?: next?.let { (it.ref as Ref.Server).fileId }
                val (season, episode) = episodeNumbers(next?.subtitle ?: itemRef.playSubtitle)
                fileId?.let { PlayAction(playLabel((next?.progress ?: 0f) > 0f, season, episode), PlayTarget.Server(session.serverId, it)) }
            }
            else -> (body.obj("file")?.int("fileId") ?: itemRef.fileId)?.let {
                PlayAction(playLabel((item.progress ?: 0f) > 0f), PlayTarget.Server(session.serverId, it))
            }
        }
        val focusCard = if (card.kind == Kind.EPISODE) episodes.firstOrNull { it.key == card.key }
        else (play?.target as? PlayTarget.Server)?.let { target ->
            episodes.firstOrNull { (it.ref as Ref.Server).fileId == target.fileId }
        }
        return Detail(
            card = item,
            meta = item.metaLine(),
            seasons = seasons,
            play = play,
            focusEpisode = focusCard?.key,
            focusSeason = focusCard?.season,
            watched = watch?.bool("played") ?: false,
            watchlist = itemJson.bool("watchlist"),
        )
    }

    override suspend fun episodes(detail: Detail, season: Int): List<Card> =
        synchronized(episodeCache) { episodeCache[detail.card.key].orEmpty() }
            .filter { it.season == season }

    override fun playTarget(card: Card): PlayTarget? =
        (card.ref as? Ref.Server)?.fileId?.takeIf { card.kind == Kind.EPISODE }?.let { PlayTarget.Server(session.serverId, it) }

    override suspend fun setWatched(detail: Detail, watched: Boolean) {
        val id = (detail.card.ref as Ref.Server).id
        ServerApi.send(session, "POST", "/api/watch/$id/played", JSONObject().put("played", watched))
    }

    override suspend fun setWatchlist(detail: Detail, on: Boolean) {
        val id = (detail.card.ref as Ref.Server).id
        ServerApi.send(session, "PUT", "/api/items/$id/flags", JSONObject().put("watchlist", on))
    }

    private fun card(json: JSONObject): Card? {
        val id = json.int("id") ?: return null
        val kind = when (json.str("kind")) {
            "movie" -> Kind.MOVIE
            "series" -> Kind.SERIES
            "episode" -> Kind.EPISODE
            else -> return null
        }
        val season = json.int("seasonNumber")
        val episode = json.int("episodeNumber")
        val name = json.str("name").orEmpty()
        val watch = json.obj("watch")
        val position = watch?.double("position") ?: 0.0
        val duration = watch?.double("duration") ?: 0.0
        val played = watch?.bool("played") ?: false
        return Card(
            key = "s:${session.serverId}:$id",
            kind = kind,
            title = if (kind == Kind.EPISODE) json.str("parentTitle") ?: name else name,
            subtitle = if (kind == Kind.EPISODE) {
                listOfNotNull(
                    if (season != null && episode != null) "S$season E$episode" else null,
                    name.takeIf { it.isNotEmpty() },
                ).joinToString(" · ")
            } else json.int("year")?.toString(),
            year = json.int("year"),
            overview = json.str("overview"),
            rating = json.double("rating"),
            runtime = json.int("runtime"),
            certification = json.str("certification"),
            poster = sized(json.str("poster"), 342),
            wide = sized(json.str("still") ?: json.str("backdrop"), 480),
            backdrop = sized(json.str("backdrop"), Device.backdropWidth),
            logo = sized(json.str("logo"), 600),
            progress = if (!played && duration > 0 && position > 0) (position / duration).toFloat().coerceIn(0f, 1f) else null,
            played = played,
            season = season,
            ref = Ref.Server(
                server = session.serverId,
                id = id,
                tmdbId = json.int("tmdbId"),
                publicId = json.str("publicId"),
                fileId = json.int("fileId"),
                parentPublicId = json.str("parentPublicId") ?: json.int("parentId")?.toString(),
                playFileId = json.int("playFileId"),
                playSubtitle = json.str("playSubtitle"),
            ),
        )
    }

    /** Server artwork URLs accept `?w=`; never decode larger than the card needs. */
    private fun sized(path: String?, width: Int): String? {
        if (path.isNullOrEmpty()) return null
        if (!path.startsWith("/api/")) return path
        val base = path.substringBefore('?')
        val query = path.substringAfter('?', "").split('&').filter { it.isNotEmpty() && !it.startsWith("w=") }
        return session.address + base + "?" + (query + "w=$width").joinToString("&")
    }

    private fun episodeNumbers(value: String?): Pair<Int?, Int?> {
        val match = Regex("""S(\d+)\s*E(\d+)""", RegexOption.IGNORE_CASE).find(value ?: return null to null) ?: return null to null
        return match.groupValues[1].toInt() to match.groupValues[2].toInt()
    }

    companion object {
        const val PAGE = 60
    }
}
