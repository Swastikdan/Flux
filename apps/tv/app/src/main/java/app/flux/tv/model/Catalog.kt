package app.flux.tv.model

enum class Kind { MOVIE, SERIES, EPISODE }

/** Where a card came from; screens never look inside, the owning catalog does. */
sealed interface Ref {
    data class Server(
        val id: Int,
        val publicId: String?,
        val fileId: Int?,
        val parentPublicId: String?,
        val playFileId: Int?,
        val playSubtitle: String?,
    ) : Ref

    data class Online(val type: String, val tmdbId: Int, val season: Int?, val episode: Int?) : Ref
}

data class Card(
    val key: String,
    val kind: Kind,
    val title: String,
    /** Episode line ("S9 E2 · The Pickle Gambit") or year. */
    val subtitle: String?,
    val year: Int?,
    val overview: String?,
    val rating: Double?,
    val runtime: Int?,
    val certification: String?,
    val poster: String?,
    /** 16:9 artwork for wide cards (episode still, else backdrop). */
    val wide: String?,
    /** Full-screen backdrop. */
    val backdrop: String?,
    val logo: String?,
    val progress: Float?,
    val played: Boolean,
    /** Season number for episode cards. */
    val season: Int?,
    val ref: Ref,
)

data class Row(val title: String, val items: List<Card>, val wide: Boolean, val icon: RowIcon)

enum class RowIcon { CONTINUE, RECENT, NONE }

data class Home(val featured: Card?, val rows: List<Row>)

data class Season(val number: Int, val name: String)

sealed interface PlayTarget {
    data class Server(val fileId: Int) : PlayTarget
    data class Online(
        val type: String,
        val tmdbId: Int,
        val season: Int?,
        val episode: Int?,
        val title: String,
        val poster: String?,
        val backdrop: String?,
    ) : PlayTarget
}

data class PlayAction(val label: String, val target: PlayTarget)

data class Detail(
    val card: Card,
    val meta: List<String>,
    val seasons: List<Season>,
    val play: PlayAction?,
    /** Key of the episode the Play button starts, so its card gets focus. */
    val focusEpisode: String?,
    val focusSeason: Int?,
    val watched: Boolean?,
    val watchlist: Boolean?,
)

data class Sort(val label: String, val value: String)

/** A browsable source: a paired Flux Server or the online (TMDB + Vidy) catalog. */
interface Catalog {
    val sorts: List<Sort>
    suspend fun home(): Home
    suspend fun browse(kind: Kind, sort: Sort, page: Int): List<Card>
    suspend fun search(query: String): List<Card>
    suspend fun detail(card: Card): Detail
    suspend fun episodes(detail: Detail, season: Int): List<Card>
    /** Episode cards play directly; null for titles that open a detail page. */
    fun playTarget(card: Card): PlayTarget?
    suspend fun setWatched(detail: Detail, watched: Boolean)
    suspend fun setWatchlist(detail: Detail, on: Boolean)
}

fun Card.metaLine(): List<String> = buildList {
    add(
        when (kind) {
            Kind.MOVIE -> "Movie"
            Kind.SERIES -> "TV Show"
            Kind.EPISODE -> subtitle ?: "Episode"
        },
    )
    rating?.takeIf { it > 0 }?.let { add("★ %.1f".format(it)) }
    certification?.let(::add)
    runtime?.takeIf { it > 0 }?.let { add(formatRuntime(it)) }
    if (kind != Kind.EPISODE) year?.let { add(it.toString()) }
}

fun formatRuntime(minutes: Int): String =
    if (minutes >= 60) "${minutes / 60}h ${minutes % 60}min" else "${minutes}min"
