package app.flux.tv.model

import org.junit.Assert.assertEquals
import org.junit.Test

class MergedCatalogTest {
    @Test
    fun sameTitleOnTwoServersAndOnlineBecomesOneCardWithTheFirstServerFirst() {
        val first = server("home", 1, tmdb = 550)
        val second = server("nas", 9, tmdb = 550)
        val online = online(550)
        val unmatched = server("nas", 10, tmdb = null)

        val merged = MergedCatalog.merge(listOf(first, unmatched, second, online))

        assertEquals(listOf(first.key, unmatched.key), merged.map { it.key })
        assertEquals(listOf(second.key, online.key), merged.first().alternates.map { it.key })
    }

    private fun server(id: String, item: Int, tmdb: Int?) =
        card("s:$id:$item", Ref.Server(id, item, tmdb, null, null, null, null, null))

    private fun online(tmdb: Int) = card("o:movie:$tmdb", Ref.Online("movie", tmdb, null, null))

    private fun card(key: String, ref: Ref) = Card(
        key, Kind.MOVIE, "Fight Club", null, 1999, null, null, null, null, null, null, null, null,
        null, false, null, ref,
    )
}
