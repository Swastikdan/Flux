package app.flux.tv.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.Surface
import app.flux.tv.R
import app.flux.tv.server.FoundServer
import app.flux.tv.server.discoverServers
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.Flux
import app.flux.tv.core.Http
import app.flux.tv.server.ServerApi
import app.flux.tv.server.UntrustedServer
import app.flux.tv.ui.FluxColors
import app.flux.tv.ui.PillButton
import app.flux.tv.ui.TvTextField
import app.flux.tv.ui.reveal
import kotlinx.coroutines.launch

private enum class Step { ADDRESS, TRUST, SIGN_IN }

@Composable
fun ConnectScreen(onConnected: () -> Unit, onBack: () -> Unit) {
    var phones by remember { mutableStateOf(false) }
    if (phones) {
        NearbyPhones { phones = false }
        return
    }
    val scope = rememberCoroutineScope()
    var step by rememberSaveable { mutableStateOf(Step.ADDRESS) }
    var address by rememberSaveable { mutableStateOf("") }
    var normalized by rememberSaveable { mutableStateOf("") }
    var fingerprint by rememberSaveable { mutableStateOf("") }
    var usePassword by rememberSaveable { mutableStateOf(false) }
    var code by rememberSaveable { mutableStateOf("") }
    var username by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val first = remember { FocusRequester() }
    val firstServer = remember { FocusRequester() }
    val context = LocalContext.current
    // Browse the LAN only while the address step is on screen.
    val found by produceState(emptyList<FoundServer>(), step) {
        if (step == Step.ADDRESS) discoverServers(context).collect { value = it }
    }

    fun run(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                block()
            } catch (untrusted: UntrustedServer) {
                fingerprint = untrusted.fingerprint
                step = Step.TRUST
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failure.message ?: "Could not reach the server."
            } finally {
                busy = false
            }
        }
    }

    BackHandler {
        if (step == Step.ADDRESS) onBack() else step = Step.ADDRESS
    }

    BrandScreen(
        title = when (step) {
            Step.ADDRESS -> "Connect to Flux Server"
            Step.TRUST -> "Trust this server?"
            Step.SIGN_IN -> "Sign in"
        },
        subtitle = when (step) {
            Step.ADDRESS -> if (found.isEmpty()) "Enter the address shown in your server's device settings." else "Pick a server on your network, or enter its address."
            Step.TRUST -> "Check that this code matches the certificate fingerprint in Flux Server."
            Step.SIGN_IN -> if (usePassword) "Use your Flux account." else "Create a pairing code in Flux Server's device settings."
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            when (step) {
                Step.ADDRESS -> {
                    PillButton(null, "Connect a phone", { phones = true })
                    if (found.isNotEmpty()) {
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.reveal()) {
                            found.forEachIndexed { index, server ->
                                ServerTile(
                                    server,
                                    onClick = {
                                        address = server.address
                                        run {
                                            normalized = ServerApi.normalize(server.address)
                                            ServerApi.probe(normalized)
                                            step = Step.SIGN_IN
                                        }
                                    },
                                    modifier = if (index == 0) Modifier.focusRequester(firstServer) else Modifier,
                                )
                            }
                        }
                    }
                    TvTextField(
                        address, { address = it }, "192.168.1.20:8766",
                        Modifier.width(460.dp).focusRequester(first).reveal(140),
                        keyboardType = KeyboardType.Uri,
                        imeAction = ImeAction.Go,
                    )
                    PillButton(null, if (busy) "Connecting…" else "Continue", {
                        run {
                            normalized = ServerApi.normalize(address)
                            ServerApi.probe(normalized)
                            step = Step.SIGN_IN
                        }
                    }, Modifier.reveal(180))
                }
                Step.TRUST -> {
                    Text(
                        fingerprint.chunked(48).joinToString("\n"),
                        fontFamily = FontFamily.Monospace,
                        color = FluxColors.Muted,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        PillButton(null, "Trust server", {
                            run {
                                Http.trust(fingerprint)
                                ServerApi.probe(normalized)
                                step = Step.SIGN_IN
                            }
                        }, Modifier.focusRequester(first))
                        PillButton(null, "Back", { step = Step.ADDRESS })
                    }
                }
                Step.SIGN_IN -> {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        PillButton(null, "Pairing code", { usePassword = false }, active = !usePassword)
                        PillButton(null, "Password", { usePassword = true }, active = usePassword)
                    }
                    if (usePassword) {
                        TvTextField(username, { username = it }, "Username", Modifier.width(460.dp).focusRequester(first), imeAction = ImeAction.Next)
                        TvTextField(password, { password = it }, "Password", Modifier.width(460.dp), password = true)
                    } else {
                        TvTextField(
                            code, { code = it.filter(Char::isLetterOrDigit).take(12) }, "Pairing code",
                            Modifier.width(460.dp).focusRequester(first),
                            keyboardType = KeyboardType.Number,
                        )
                    }
                    PillButton(null, if (busy) "Signing in…" else "Sign in", {
                        run {
                            val session = if (usePassword) ServerApi.pair(normalized, null, username, password)
                            else ServerApi.pair(normalized, code, null, null)
                            Flux.addServer(session)
                            onConnected()
                        }
                    })
                }
            }
            error?.let { Text(it, color = FluxColors.Danger, style = MaterialTheme.typography.bodyLarge) }
        }
    }

    LaunchedEffect(step, usePassword) { runCatching { first.requestFocus() } }
    // A server appearing on the network takes focus unless an address is already being typed.
    LaunchedEffect(found.isNotEmpty()) {
        if (found.isNotEmpty() && step == Step.ADDRESS && address.isBlank()) runCatching { firstServer.requestFocus() }
    }
}

@Composable
private fun ServerTile(server: FoundServer, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(18.dp)
    Surface(
        onClick = onClick,
        modifier = modifier.size(300.dp, 96.dp),
        shape = ClickableSurfaceDefaults.shape(shape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = FluxColors.Surface,
            contentColor = Color.White,
            focusedContainerColor = FluxColors.Elevated,
            focusedContentColor = Color.White,
        ),
        border = ClickableSurfaceDefaults.border(
            border = Border(BorderStroke(1.dp, FluxColors.Line), shape = shape),
            focusedBorder = Border(BorderStroke(3.dp, Color.White), shape = shape),
        ),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1.03f),
    ) {
        Row(Modifier.fillMaxSize().padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(painterResource(R.drawable.ic_server), null, Modifier.size(28.dp))
            Spacer(Modifier.width(16.dp))
            Column {
                Text(server.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(
                    server.address.removePrefix("https://"),
                    style = MaterialTheme.typography.bodyMedium,
                    color = FluxColors.Muted,
                    maxLines = 1,
                )
            }
        }
    }
}
