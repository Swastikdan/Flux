package app.flux.tv.model

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

/**
 * Several sources shown as one: every paired server, plus online titles in
 * Hybrid mode. Earlier sources win, so servers come before online and the
 * first-added server before the rest. The same title from several sources is
 * one card whose [Card.alternates] hold the other copies.
 */
class MergedCatalog(private val sources: List<Source>) : Catalog {
    /** [owns] says whether a card came from this source. */
    class Source(val catalog: Catalog, val label: String?, val owns: (Ref) -> Boolean)

    override val sorts = sources.first().catalog.sorts

    override suspend fun home(): Home = coroutineScope {
        val homes = sources.map { source -> async { source to runCatching { source.catalog.home() }.getOrNull() } }.awaitAll()
        if (homes.all { it.second == null }) throw IllegalStateException("None of your sources could be reached.")
        // Rows with the same title (Continue watching, Recently added…) merge across sources.
        val rows = LinkedHashMap<String, Row>()
        homes.forEach { (source, home) ->
            home?.rows?.forEach { row ->
                val items = row.items.map { it.labelled(source) }
                rows[row.title] = rows[row.title]?.let { it.copy(items = it.items + items) } ?: row.copy(items = items)
            }
        }
        Home(
            featured = homes.firstNotNullOfOrNull { (source, home) -> home?.featured?.labelled(source) },
            rows = rows.values.map { it.copy(items = merge(it.items)) },
        )
    }

    override suspend fun browse(kind: Kind, sort: Sort, page: Int): List<Card> = gather { catalog ->
        catalog.browse(kind, catalog.sorts.firstOrNull { it.label == sort.label } ?: catalog.sorts.first(), page)
    }

    override suspend fun search(query: String): List<Card> = gather { it.search(query) }

    override suspend fun detail(card: Card): Detail {
        val detail = owner(card).detail(card)
        val alternates = card.alternates.ifEmpty { detail.card.alternates }
        return detail.copy(card = detail.card.copy(source = card.source, alternates = alternates))
    }

    override suspend fun episodes(detail: Detail, season: Int) = owner(detail.card).episodes(detail, season)

    override fun playTarget(card: Card) = owner(card).playTarget(card)

    override suspend fun setWatched(detail: Detail, watched: Boolean) = owner(detail.card).setWatched(detail, watched)

    override suspend fun setWatchlist(detail: Detail, on: Boolean) = owner(detail.card).setWatchlist(detail, on)

    private fun owner(card: Card) = sources.first { it.owns(card.ref) }.catalog

    private fun Card.labelled(source: Source) = if (source.label == null) this else copy(source = source.label)

    private suspend fun gather(load: suspend (Catalog) -> List<Card>): List<Card> = coroutineScope {
        val results = sources.map { source ->
            async { runCatching { load(source.catalog) }.map { list -> list.map { it.labelled(source) } } }
        }.awaitAll()
        if (results.all { it.isFailure }) throw results.first().exceptionOrNull()!!
        merge(results.flatMap { it.getOrDefault(emptyList()) })
    }

    companion object {
        /** One card per title, in first-seen order; later copies become alternates. */
        fun merge(cards: List<Card>): List<Card> {
            val out = LinkedHashMap<String, Card>()
            cards.forEach { card ->
                val existing = out[card.identity]
                out[card.identity] = existing?.copy(alternates = existing.alternates + card) ?: card
            }
            return out.values.toList()
        }
    }
}
