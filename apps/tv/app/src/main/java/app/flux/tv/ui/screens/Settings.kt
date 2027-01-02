package app.flux.tv.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.BuildConfig
import app.flux.tv.Flux
import app.flux.tv.core.AppMode
import app.flux.tv.core.Device
import app.flux.tv.core.Updater
import app.flux.tv.ui.FluxColors
import app.flux.tv.ui.PillButton
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(nav: Nav) {
    var phones by remember { mutableStateOf(false) }
    if (phones) {
        NearbyPhones { phones = false }
        return
    }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val first = remember { FocusRequester() }
    val mode = Flux.mode

    fun choose(next: AppMode) {
        Flux.chooseMode(next)
        if (Flux.needsServer) nav.reset(Route.Connect)
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState())
            .padding(start = RailWidth + 20.dp, top = 36.dp, bottom = 60.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Settings", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)

        PillButton(null, "Connect a phone", { phones = true })
        Section("Source")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            AppMode.entries.forEachIndexed { index, option ->
                PillButton(
                    null, option.label, { if (option != mode) choose(option) },
                    if (option == mode || (mode == null && index == 0)) Modifier.focusRequester(first) else Modifier,
                    active = option == mode,
                )
            }
        }

        if (mode != AppMode.ONLINE) {
            Section("Servers")
            Flux.servers.forEach { server ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text(
                        "${server.username} @ ${server.name}",
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.width(420.dp),
                    )
                    PillButton(null, "Remove server", { Flux.removeServer(server) })
                }
            }
            PillButton(null, "Add server", { nav.push(Route.Connect) })
        }

        if (mode != AppMode.ONLINE) {
            Section("Labs")
            var handoff by remember { mutableStateOf(Flux.prefs.handoff) }
            PillButton(null, "Resume from other devices · ${if (handoff) "On" else "Off"}", {
                handoff = !handoff
                Flux.prefs.handoff = handoff
            }, active = handoff)
        }

        Section("Updates")
        val state = Updater.state
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            when (state) {
                is Updater.State.Ready -> PillButton(null, "Install ${state.release.version}", { Updater.install(context) })
                else -> PillButton(null, "Check for updates", { scope.launch { Updater.check(context, Flux.prefs) } })
            }
            Text(
                when (state) {
                    Updater.State.Idle -> ""
                    Updater.State.Checking -> "Checking…"
                    Updater.State.UpToDate -> "Flux is up to date"
                    is Updater.State.Downloading -> "Downloading ${state.release.version} · ${state.percent}%"
                    is Updater.State.Ready -> "Ready to install"
                    is Updater.State.Failed -> state.message
                },
                style = MaterialTheme.typography.bodyLarge,
                color = if (state is Updater.State.Failed) FluxColors.Danger else FluxColors.Muted,
            )
        }

        Text(
            "Version ${BuildConfig.VERSION_NAME}${if (Device.lowRam) " · Low-memory mode" else ""}",
            style = MaterialTheme.typography.bodyMedium,
            color = FluxColors.Muted,
        )
    }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
}

@Composable
private fun Section(title: String) {
    Text(title, style = MaterialTheme.typography.titleSmall, color = FluxColors.Muted, modifier = Modifier.padding(top = 8.dp))
}
