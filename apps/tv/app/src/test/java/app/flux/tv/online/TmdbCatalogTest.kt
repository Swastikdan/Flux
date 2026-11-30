package app.flux.tv.online

import java.util.Date
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Test

class TmdbCatalogTest {
    @Test
    fun formatsTheIsoDateInTheLocalTimeZoneForReleaseCutoffs() {
        val newYearUtc = Date(1_735_689_600_000L)
        assertEquals("2025-01-01", tmdbDate(newYearUtc, TimeZone.getTimeZone("UTC")))
        assertEquals("2024-12-31", tmdbDate(newYearUtc, TimeZone.getTimeZone("America/Los_Angeles")))
    }
}
