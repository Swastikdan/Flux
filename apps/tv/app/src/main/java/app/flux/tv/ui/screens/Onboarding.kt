package app.flux.tv.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import app.flux.tv.R
import app.flux.tv.ui.BrandMark
import app.flux.tv.ui.FluxColors
import app.flux.tv.ui.Motion
import app.flux.tv.ui.reveal

/** Shared layout for first-run screens: brand mark, headline, supporting line, content. */
@Composable
fun BrandScreen(title: String, subtitle: String?, content: @Composable ColumnScope.() -> Unit) {
    Box(
        Modifier
            .fillMaxSize()
            .background(Brush.radialGradient(listOf(FluxColors.Surface, FluxColors.Background), radius = 1400f)),
    ) {
        Column(Modifier.fillMaxSize().padding(start = 72.dp, end = 72.dp, top = 48.dp, bottom = 40.dp)) {
            BrandMark(Modifier.reveal())
            Spacer(Modifier.height(56.dp))
            Text(title, style = MaterialTheme.typography.displaySmall.copy(fontSize = 40.sp, fontWeight = FontWeight.Black, letterSpacing = (-1).sp), modifier = Modifier.reveal(60))
            if (subtitle != null) {
                Spacer(Modifier.height(10.dp))
                Text(subtitle, style = MaterialTheme.typography.bodyLarge, color = FluxColors.Muted, modifier = Modifier.reveal(100))
            }
            Spacer(Modifier.height(36.dp))
            content()
        }
    }
}

@Composable
fun OnboardingScreen(onServer: () -> Unit, onOnline: () -> Unit) {
    val first = remember { FocusRequester() }
    var onlineFocused by remember { mutableStateOf(false) }
    BrandScreen("How do you like to watch?", "Choose your Flux experience. You can change it later in Settings.") {
        Row(horizontalArrangement = Arrangement.spacedBy(20.dp)) {
            ModeCard(
                R.drawable.ic_server, "Flux Server",
                "Stream your own library from a Flux Server on your network.",
                onServer, Modifier.focusRequester(first).reveal(160),
            )
            ModeCard(
                R.drawable.ic_globe, "Fully online",
                "Browse and watch online. No server or library needed.",
                onOnline, Modifier.onFocusChanged { onlineFocused = it.isFocused }.reveal(220),
            )
        }
        Spacer(Modifier.weight(1f))
        AnimatedVisibility(onlineFocused, enter = fadeIn(tween(Motion.enter)), exit = fadeOut(tween(Motion.exit))) {
            Text(
                "Flux does not host online titles. Metadata comes from TMDB and playback uses third-party sources.",
                style = MaterialTheme.typography.bodySmall,
                color = FluxColors.Muted,
            )
        }
    }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }
}

@Composable
private fun ModeCard(icon: Int, title: String, description: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(18.dp)
    Surface(
        onClick = onClick,
        modifier = modifier.size(360.dp, 176.dp),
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
        Column(Modifier.padding(24.dp)) {
            Icon(painterResource(icon), null, Modifier.size(28.dp))
            Spacer(Modifier.weight(1f))
            Text(title, style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(6.dp))
            Text(description, style = MaterialTheme.typography.bodyMedium, color = FluxColors.Muted, maxLines = 2)
        }
    }
}
