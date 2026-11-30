package app.flux.tv.server

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ServerApiTest {
    @Test
    fun bareLanAddressUsesHttpsAndKeepsItsPort() {
        assertEquals("https://192.0.2.20:8766", ServerApi.normalize(" 192.0.2.20:8766/ "))
    }

    @Test
    fun ipv6AddressMatchesTheFormatUsedByLanDiscovery() {
        assertEquals("https://[2001:db8::20]:8766", ServerApi.normalize("https://[2001:db8::20]:8766"))
    }

    @Test
    fun pastedLinkIsReducedToItsOrigin() {
        assertEquals("https://flux.example", ServerApi.normalize("https://Flux.example:443/connect?from=tv#setup"))
    }

    @Test
    fun invalidAndCredentialBearingAddressesAreRejected() {
        for (address in listOf("", "ftp://flux.example", "https://viewer:password@flux.example")) {
            assertThrows(ServerError::class.java) { ServerApi.normalize(address) }
        }
    }
}
