package app.flux.tv.core

import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HttpTest {
    @After
    fun clearSession() {
        Http.session(null)
    }

    @Test
    fun attachesTheSessionTokenToRequestsToThePairedOrigin() {
        Http.session(ServerSession("https://flux.example:8766", "first", "fixture-token", "viewer"))
        assertEquals("Bearer fixture-token", authorization("https://flux.example:8766/api/home"))
    }

    @Test
    fun leavesRequestsToOtherOriginsUnauthenticated() {
        Http.session(ServerSession("https://flux.example:8766", "first", "fixture-token", "viewer"))
        for (url in listOf("https://other.example:8766", "http://flux.example:8766", "https://flux.example:8767")) {
            assertNull(authorization(url))
        }
    }

    @Test
    fun switchingServersAndSigningOutClearThePreviousAuthorization() {
        Http.session(ServerSession("https://first.example", "first", "first-token", "viewer"))
        Http.session(ServerSession("https://second.example", "second", "second-token", "viewer"))
        assertNull(authorization("https://first.example"))
        assertEquals("Bearer second-token", authorization("https://second.example"))

        Http.session(null)
        assertNull(authorization("https://second.example"))
    }

    private fun authorization(url: String): String? =
        Http.withSessionAuthorization(Request.Builder().url(url).build()).header("Authorization")
}
