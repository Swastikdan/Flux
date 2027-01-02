package app.flux.tv.server

import android.os.Build
import app.flux.tv.core.Http
import app.flux.tv.core.ServerSession
import app.flux.tv.core.str
import javax.net.ssl.SSLException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

class ServerError(message: String, val status: Int = 0) : Exception(message)

/** The server presented a certificate the TV does not trust yet. */
class UntrustedServer(val fingerprint: String) : Exception("Untrusted server certificate")

private val JSON = "application/json".toMediaType()

object ServerApi {
    /** Only invalidate the exact session that made this request. */
    var onUnauthorized: (ServerSession) -> Unit = {}

    fun normalize(raw: String): String {
        val value = raw.trim().trimEnd('/')
        if (value.isEmpty()) throw ServerError("Enter the server address.")
        val withScheme = if (Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE).containsMatchIn(value)) value else "https://$value"
        val url = withScheme.toHttpUrlOrNull() ?: throw ServerError("Enter a valid address, like 192.168.1.20:8766.")
        if (url.username.isNotEmpty() || url.password.isNotEmpty()) throw ServerError("Remove the username and password from the server address.")
        return url.newBuilder()
            .encodedPath("/")
            .query(null)
            .fragment(null)
            .build()
            .toString()
            .removeSuffix("/")
    }

    /** Returns the stable server id. */
    suspend fun probe(address: String): String = withContext(Dispatchers.IO) {
        val body = try {
            call(Request.Builder().url("$address/api/server/status").build())
        } catch (error: SSLException) {
            val fingerprint = Http.peekCertificate("$address/api/server/status")
            throw if (fingerprint != null) UntrustedServer(fingerprint) else ServerError("Could not connect securely to this server.")
        }
        body.str("serverId") ?: throw ServerError("No Flux Server answered at this address. Check the address and port.")
    }

    suspend fun pair(address: String, code: String?, username: String?, password: String?): ServerSession =
        withContext(Dispatchers.IO) {
            val serverId = probe(address)
            val name = "Flux TV (${Build.MODEL})"
            val (path, payload) = if (code != null) {
                "/api/auth/pair" to JSONObject().put("code", code.trim()).put("name", name)
            } else {
                "/api/auth/login" to JSONObject().put("username", username?.trim()).put("password", password).put("name", name)
            }
            val body = call(
                Request.Builder().url("$address$path").post(payload.toString().toRequestBody(JSON)).build(),
            )
            val token = body.str("token") ?: throw ServerError("Could not finish signing in. The server response was missing login details.")
            ServerSession(
                address = address,
                serverId = body.str("serverId") ?: serverId,
                token = token,
                username = body.optJSONObject("user")?.str("username") ?: username.orEmpty(),
            )
        }

    suspend fun get(session: ServerSession, path: String): JSONObject = withContext(Dispatchers.IO) {
        call(Request.Builder().url(session.address + path).tag(ServerSession::class.java, session).build())
    }

    suspend fun send(session: ServerSession, method: String, path: String, body: JSONObject?): JSONObject =
        withContext(Dispatchers.IO) {
            val request = Request.Builder().url(session.address + path).tag(ServerSession::class.java, session)
                .method(method, body?.toString()?.toRequestBody(JSON))
                .build()
            call(request)
        }

    private fun call(request: Request): JSONObject {
        Http.client.newCall(request.newBuilder().header("Accept", "application/json").build()).execute().use { response ->
            val text = response.body.string()
            if (response.code == 401 && !request.url.encodedPath.startsWith("/api/auth/")) {
                request.tag(ServerSession::class.java)?.let(onUnauthorized)
                throw ServerError("Your sign-in expired. This server was removed—add it again to reconnect.", 401)
            }
            if (!response.isSuccessful) {
                val message = runCatching { JSONObject(text).str("error") }.getOrNull()
                throw ServerError(message ?: "The server returned an error (code ${response.code}).", response.code)
            }
            return runCatching { JSONObject(text) }.getOrElse { JSONObject() }
        }
    }
}
