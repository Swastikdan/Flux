package app.flux.tv.model

enum class Kind { MOVIE, SERIES, EPISODE }

/** Where a card came from; screens never look inside, the owning catalog does. */
sealed interface Ref {
    data class Server(
        /** serverId of the paired server that owns this card. */
        val server: String,
        val id: Int,
        val tmdbId: Int?,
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
    /** Badge for mixed sources: "Online", or a server name when several are paired. */
    val source: String? = null,
    /** The same title on other sources, server copies first. */
    val alternates: List<Card> = emptyList(),
)

/** Cross-source identity: same TMDB title on any server or online. */
val Card.identity: String
    get() = when (val ref = ref) {
        is Ref.Server -> ref.tmdbId?.takeIf { kind != Kind.EPISODE }?.let { "${kind}:$it" } ?: key
        is Ref.Online -> if (kind == Kind.EPISODE) key else "${kind}:${ref.tmdbId}"
    }

data class Row(val title: String, val items: List<Card>, val wide: Boolean, val icon: RowIcon)

enum class RowIcon { CONTINUE, RECENT, NONE }

data class Home(val featured: Card?, val rows: List<Row>)

data class Season(val number: Int, val name: String)

sealed interface PlayTarget {
    data class Server(val server: String, val fileId: Int) : PlayTarget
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
    /** Similar titles shown under the seasons. */
    val more: List<Card> = emptyList(),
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

/** "Play", "Resume", "Play S1 E1", "Resume S2 E3". */
fun playLabel(resume: Boolean, season: Int? = null, episode: Int? = null): String {
    val verb = if (resume) "Resume" else "Play"
    return if (season != null && episode != null) "$verb S$season E$episode" else verb
}
