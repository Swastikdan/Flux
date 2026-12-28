package app.flux.tv.core

import okhttp3.Request
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HttpTest {
    @After
    fun clearSession() {
        Http.sessions(emptyList())
    }

    @Test
    fun attachesTheSessionTokenToRequestsToThePairedOrigin() {
        Http.sessions(listOf(ServerSession("https://flux.example:8766", "first", "fixture-token", "viewer")))
        assertEquals("Bearer fixture-token", authorization("https://flux.example:8766/api/home"))
    }

    @Test
    fun leavesRequestsToOtherOriginsUnauthenticated() {
        Http.sessions(listOf(ServerSession("https://flux.example:8766", "first", "fixture-token", "viewer")))
        for (url in listOf("https://other.example:8766", "http://flux.example:8766", "https://flux.example:8767")) {
            assertNull(authorization(url))
        }
    }

    @Test
    fun eachServerGetsOnlyItsOwnTokenAndRemovingOneClearsIt() {
        val first = ServerSession("https://first.example", "first", "first-token", "viewer")
        val second = ServerSession("https://second.example", "second", "second-token", "viewer")
        Http.sessions(listOf(first, second))
        assertEquals("Bearer first-token", authorization("https://first.example"))
        assertEquals("Bearer second-token", authorization("https://second.example"))

        Http.sessions(listOf(second))
        assertNull(authorization("https://first.example"))
        assertEquals("Bearer second-token", authorization("https://second.example"))
    }

    @Test(expected = java.io.IOException::class)
    fun cannotReplayProgressWithAReplacementToken() {
        val first = ServerSession("https://flux.example", "first", "token-a", "viewer")
        val request = Request.Builder().url("${first.address}/api/progress")
            .tag(ServerSession::class.java, first).build()
        Http.sessions(listOf(first.copy(token = "token-b", username = "other")))
        Http.withSessionAuthorization(request)
    }

    private fun authorization(url: String): String? =
        Http.withSessionAuthorization(Request.Builder().url(url).build()).header("Authorization")
}
