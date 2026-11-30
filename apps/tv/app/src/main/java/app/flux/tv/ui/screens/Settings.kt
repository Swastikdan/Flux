package app.flux.tv.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.BuildConfig
import app.flux.tv.Flux
import app.flux.tv.core.AppMode
import app.flux.tv.core.Device
import app.flux.tv.ui.FluxColors
import app.flux.tv.ui.PillButton

@Composable
fun SettingsScreen(nav: Nav) {
    val first = remember { FocusRequester() }
    val session = Flux.session
    Column(
        Modifier.fillMaxSize().padding(start = RailWidth + 20.dp, top = 36.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Settings", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(
            if (Flux.mode == AppMode.ONLINE) "Online"
            else "Flux Server · ${session?.username.orEmpty()} @ ${session?.address.orEmpty()}",
            style = MaterialTheme.typography.titleMedium,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (Flux.mode == AppMode.ONLINE) {
                PillButton(null, "Use Flux Server", {
                    Flux.useServer(null)
                    nav.reset(if (Flux.session == null) Route.Connect else Route.Main)
                }, Modifier.focusRequester(first))
            } else {
                PillButton(null, "Use Online", { Flux.useOnline() }, Modifier.focusRequester(first))
                PillButton(null, "Sign out", { Flux.signOut() })
            }
        }
        Text(
            "Version ${BuildConfig.VERSION_NAME}${if (Device.lowRam) " · Low-memory mode" else ""}",
            style = MaterialTheme.typography.bodyMedium,
            color = FluxColors.Muted,
        )
    }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
}
