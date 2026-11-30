package app.flux.tv.online

import app.flux.tv.BuildConfig
import app.flux.tv.core.Device
import app.flux.tv.core.Http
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
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject

/**
 * Online catalog: TMDB metadata (bundled read token, like the mobile app) and
 * Vidy playback. Responses are kept in a small in-memory LRU for back navigation.
 */
class TmdbCatalog(private val progress: OnlineProgress) : Catalog {
    private val cache = object : LinkedHashMap<String, Pair<Long, JSONObject>>(32, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pair<Long, JSONObject>>?) =
            size > if (Device.lowRam) 16 else 48
    }

    override val sorts = listOf(
        Sort("Popular", "popularity.desc"),
        Sort("Top rated", "vote_average.desc"),
        Sort("Newest", "date.desc"),
    )

    override suspend fun home(): Home = coroutineScope {
        val sections = listOf(
            Triple("Trending", "/trending/all/week", null),
            Triple("Popular movies", "/movie/popular", "movie"),
            Triple("Popular TV shows", "/tv/popular", "tv"),
            Triple("Top rated movies", "/movie/top_rated", "movie"),
            Triple("Top rated TV shows", "/tv/top_rated", "tv"),
        ).map { (title, path, type) -> async { title to list(path, type) } }.map { it.await() }
        val continueRow = progress.latestByTitle()
            .filter { !it.played && it.position >= 15 }
            .take(20)
            .map(::continueCard)
        val rows = buildList {
            if (continueRow.isNotEmpty()) add(Row("Continue watching", continueRow, wide = true, icon = RowIcon.CONTINUE))
            sections.forEach { (title, items) -> if (items.isNotEmpty()) add(Row(title, items, false, RowIcon.NONE)) }
        }
        Home(sections.firstOrNull()?.second?.firstOrNull(), rows)
    }

    override suspend fun browse(kind: Kind, sort: Sort, page: Int): List<Card> {
        val type = if (kind == Kind.SERIES) "tv" else "movie"
        val dateField = if (type == "tv") "first_air_date" else "primary_release_date"
        val sortBy = if (sort.value == "date.desc") "$dateField.desc" else sort.value
        val extra = when (sort.value) {
            "vote_average.desc" -> "&vote_count.gte=300"
            "date.desc" -> "&$dateField.lte=${tmdbDate()}&vote_count.gte=20"
            else -> ""
        }
        return list("/discover/$type?sort_by=$sortBy&page=${page + 1}$extra&include_adult=false", type)
    }

    override suspend fun search(query: String): List<Card> =
        list("/search/multi?query=${URLEncoder.encode(query, "UTF-8")}&include_adult=false", null)

    override suspend fun detail(card: Card): Detail {
        val ref = card.ref as Ref.Online
        val type = ref.type
        val append = if (type == "tv") "images,content_ratings" else "images,release_dates"
        val json = get("/$type/${ref.tmdbId}?append_to_response=$append&include_image_language=en,null")
        val base = card(json, type) ?: card
        val logo = json.obj("images")?.optJSONArray("logos")?.optJSONObject(0)?.str("file_path")
        val certification = if (type == "tv") {
            json.obj("content_ratings")?.optJSONArray("results").mapObjects { it.takeIf { r -> r.str("iso_3166_1") == "US" }?.str("rating") }.firstOrNull()
        } else {
            json.obj("release_dates")?.optJSONArray("results").mapObjects { r ->
                if (r.str("iso_3166_1") != "US") null
                else r.optJSONArray("release_dates").mapObjects { it.str("certification") }.firstOrNull()
            }.firstOrNull()
        }
        val runtime = json.int("runtime") ?: json.optJSONArray("episode_run_time")?.optInt(0)?.takeIf { it > 0 }
        val item = base.copy(
            logo = logo?.let { image("w500", it) },
            certification = certification,
            runtime = runtime,
        )
        val seasons = json.optJSONArray("seasons").mapObjects { s ->
            val number = s.int("season_number") ?: return@mapObjects null
            if (number <= 0 || (s.int("episode_count") ?: 0) == 0) null
            else Season(number, s.str("name") ?: "Season $number")
        }
        val play = if (type == "movie") {
            val saved = progress.get("movie", ref.tmdbId, null, null)
            PlayAction(if (saved != null && !saved.played && saved.position >= 15) "Resume" else "Play", target(item, null, null))
        } else {
            val last = progress.latest("tv", ref.tmdbId)
            val season = ref.season ?: last?.season ?: seasons.firstOrNull()?.number ?: 1
            val episode = ref.episode ?: last?.episode ?: 1
            PlayAction("S${season}E$episode", target(item, season, episode))
        }
        val target = play.target as PlayTarget.Online
        val focus = target.season?.let { "o:tv:${ref.tmdbId}:$it:${target.episode}" }
        return Detail(item, item.metaLine(), seasons, play, focus, target.season, watched = null, watchlist = null)
    }

    override suspend fun episodes(detail: Detail, season: Int): List<Card> {
        val ref = detail.card.ref as Ref.Online
        val json = get("/tv/${ref.tmdbId}/season/$season")
        val today = tmdbDate()
        return json.optJSONArray("episodes").mapObjects { e ->
            val number = e.int("episode_number") ?: return@mapObjects null
            val airDate = e.str("air_date")
            if (airDate == null || airDate > today) return@mapObjects null
            val saved = progress.get("tv", ref.tmdbId, season, number)
            Card(
                key = "o:tv:${ref.tmdbId}:$season:$number",
                kind = Kind.EPISODE,
                title = detail.card.title,
                subtitle = listOfNotNull("S$season E$number", e.str("name")).joinToString(" · "),
                year = null,
                overview = e.str("overview"),
                rating = e.double("vote_average"),
                runtime = e.int("runtime"),
                certification = null,
                poster = detail.card.poster,
                wide = e.str("still_path")?.let { image("w300", it) } ?: detail.card.wide,
                backdrop = detail.card.backdrop,
                logo = null,
                progress = saved?.takeIf { !it.played && it.position > 0 }?.fraction,
                played = saved?.played == true,
                season = season,
                ref = Ref.Online("tv", ref.tmdbId, season, number),
            )
        }
    }

    override fun playTarget(card: Card): PlayTarget? {
        val ref = card.ref as? Ref.Online ?: return null
        return if (card.kind == Kind.EPISODE) target(card, ref.season, ref.episode) else null
    }

    override suspend fun setWatched(detail: Detail, watched: Boolean) = Unit
    override suspend fun setWatchlist(detail: Detail, on: Boolean) = Unit

    private fun target(card: Card, season: Int?, episode: Int?): PlayTarget.Online {
        val ref = card.ref as Ref.Online
        return PlayTarget.Online(ref.type, ref.tmdbId, season, episode, card.title, card.poster, card.backdrop)
    }

    private fun continueCard(entry: OnlineEntry) = Card(
        key = "o:${entry.type}:${entry.tmdbId}:c",
        kind = if (entry.type == "tv") Kind.EPISODE else Kind.MOVIE,
        title = entry.title,
        subtitle = if (entry.type == "tv") "S${entry.season} E${entry.episode}" else null,
        year = null, overview = null, rating = null, runtime = null, certification = null,
        poster = entry.poster,
        wide = entry.backdrop?.replace("/${backdropSize()}/", "/w780/"),
        backdrop = entry.backdrop,
        logo = null,
        progress = entry.fraction,
        played = false,
        season = entry.season,
        ref = Ref.Online(entry.type, entry.tmdbId, entry.season, entry.episode),
    )

    private suspend fun list(path: String, forcedType: String?): List<Card> =
        get(path).optJSONArray("results").mapObjects { card(it, forcedType ?: it.str("media_type")) }

    private fun card(json: JSONObject, type: String?): Card? {
        if (type != "movie" && type != "tv") return null
        val id = json.int("id") ?: return null
        val date = json.str("release_date") ?: json.str("first_air_date")
        val backdrop = json.str("backdrop_path")
        return Card(
            key = "o:$type:$id",
            kind = if (type == "tv") Kind.SERIES else Kind.MOVIE,
            title = json.str("title") ?: json.str("name") ?: return null,
            subtitle = date?.take(4),
            year = date?.take(4)?.toIntOrNull(),
            overview = json.str("overview"),
            rating = json.double("vote_average")?.takeIf { it > 0 },
            runtime = null,
            certification = null,
            poster = json.str("poster_path")?.let { image("w342", it) },
            wide = backdrop?.let { image("w780", it) },
            backdrop = backdrop?.let { image(backdropSize(), it) },
            logo = null,
            progress = null,
            played = false,
            season = null,
            ref = Ref.Online(type, id, null, null),
        )
    }

    private fun backdropSize() = "w${Device.backdropWidth}"

    private fun image(size: String, path: String) = "https://image.tmdb.org/t/p/$size$path"

    private suspend fun get(path: String): JSONObject = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        synchronized(cache) { cache[path] }?.takeIf { now - it.first < CACHE_MS }?.let { return@withContext it.second }
        if (BuildConfig.TMDB_TOKEN.isEmpty()) throw IllegalStateException("This build has no TMDB token.")
        val request = Request.Builder()
            .url("$BASE$path")
            .header("Authorization", "Bearer ${BuildConfig.TMDB_TOKEN}")
            .header("Accept", "application/json")
            .build()
        val json = Http.client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw IllegalStateException("The online catalog is unavailable (HTTP ${response.code}).")
            JSONObject(response.body.string())
        }
        synchronized(cache) { cache[path] = now to json }
        json
    }

    companion object {
        private const val BASE = "https://api.themoviedb.org/3"
        private const val CACHE_MS = 10 * 60_000L
    }
}

internal fun tmdbDate(date: Date = Date(), zone: TimeZone = TimeZone.getDefault()): String =
    SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = zone }.format(date)
