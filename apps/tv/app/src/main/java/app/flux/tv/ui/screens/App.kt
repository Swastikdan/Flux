package app.flux.tv.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Alignment
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import app.flux.tv.ui.FluxColors
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.core.Device
import app.flux.tv.ui.Motion
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.foundation.focusGroup
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.Surface
import app.flux.tv.Flux
import app.flux.tv.R
import app.flux.tv.core.AppMode
import app.flux.tv.model.Card
import app.flux.tv.model.PlayTarget
import app.flux.tv.online.WebPlayerScreen

sealed interface Route {
    val key: String

    data object Onboarding : Route { override val key = "onboarding" }
    data object Connect : Route { override val key = "connect" }
    data object Main : Route { override val key = "main" }
    data class Detail(val card: Card) : Route { override val key = "detail:${card.key}" }
    data class Player(val server: String, val fileId: Int) : Route { override val key = "player:$server:$fileId" }
    data class Web(val target: PlayTarget.Online) : Route {
        override val key = "web:${target.tmdbId}:${target.season}:${target.episode}"
    }
}

class Nav(private val stack: MutableList<Route>) {
    fun push(route: Route) { stack.add(route) }
    fun pop() { if (stack.size > 1) stack.removeAt(stack.lastIndex) }
    fun reset(route: Route) { stack.clear(); stack.add(route) }
    fun open(card: Card) = push(Route.Detail(card))
    fun play(target: PlayTarget) = push(
        when (target) {
            is PlayTarget.Server -> Route.Player(target.server, target.fileId)
            is PlayTarget.Online -> Route.Web(target)
        },
    )
    fun closePlayer() {
        Flux.homeStale = true
        pop()
    }
}

private fun startRoute(): Route = when {
    Flux.mode == null -> Route.Onboarding
    Flux.needsServer -> Route.Connect
    else -> Route.Main
}

@Composable
fun App() {
    val stack = remember { mutableStateListOf(startRoute()) }
    val nav = remember { Nav(stack) }
    val holder = rememberSaveableStateHolder()

    // Signing out (or a revoked token) sends the user back to the right start screen.
    LaunchedEffect(Flux.mode, Flux.servers) {
        val start = startRoute()
        if (start != Route.Main && stack.firstOrNull() != start) nav.reset(start)
    }

    if (stack.size > 1) BackHandler { nav.pop() }

    // Avoid blending two full screens while starting or releasing a WebView.
    AnimatedContent(
        targetState = stack.last(),
        contentKey = { it.key },
        transitionSpec = {
            if (Device.lowRam || initialState is Route.Web || targetState is Route.Web) {
                EnterTransition.None togetherWith ExitTransition.None
            } else {
                fadeIn(tween(Motion.enter, Motion.exit)) togetherWith fadeOut(tween(Motion.exit))
            }
        },
        label = "route",
    ) { route ->
    holder.SaveableStateProvider(route.key) {
        when (route) {
            Route.Onboarding -> OnboardingScreen(
                onServer = { Flux.chooseMode(AppMode.SERVER); nav.reset(Route.Connect) },
                onOnline = { Flux.chooseMode(AppMode.ONLINE); nav.reset(Route.Main) },
            )
            Route.Connect -> ConnectScreen(
                onConnected = { nav.reset(Route.Main) },
                // Adding another server from Settings returns there; a first pairing goes back to the source choice.
                onBack = {
                    if (Flux.servers.isNotEmpty()) nav.reset(Route.Main)
                    else { Flux.chooseMode(null); nav.reset(Route.Onboarding) }
                },
            )
            Route.Main -> MainScreen(nav)
            is Route.Detail -> DetailScreen(route.card, nav)
            is Route.Player -> PlayerScreen(route.server, route.fileId, onClose = nav::closePlayer, onPlay = { nav.pop(); nav.push(Route.Player(route.server, it)) })
            is Route.Web -> WebPlayerScreen(route.target, onClose = nav::closePlayer)
        }
    }
    }
}

enum class Tab(val icon: Int, val label: String) {
    HOME(R.drawable.ic_home, "Home"),
    LIBRARY(R.drawable.ic_library, "Library"),
    SEARCH(R.drawable.ic_search, "Search"),
    SETTINGS(R.drawable.ic_settings, "Settings"),
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun MainScreen(nav: Nav) {
    val catalog = Flux.catalog ?: return
    var tab by rememberSaveable { mutableStateOf(Tab.HOME) }
    var railFocused by remember { mutableStateOf(false) }
    val selected = remember { FocusRequester() }
    if (tab != Tab.HOME) BackHandler { tab = Tab.HOME }
    val context = androidx.compose.ui.platform.LocalContext.current
    LaunchedEffect(Unit) { app.flux.tv.core.Updater.checkInBackground(context, Flux.prefs) }

    // The rail widens with labels while it has focus, over a scrim, like Google TV.
    val railDuration = if (Device.lowRam) 0 else Motion.enter
    val width by animateDpAsState(if (railFocused) 216.dp else RailWidth, tween(railDuration, easing = Motion.EaseOut), label = "rail")
    val scrim by animateFloatAsState(if (railFocused) 1f else 0f, tween(railDuration, easing = Motion.EaseOut), label = "scrim")

    Box(Modifier.fillMaxSize()) {
        val content: @Composable (Tab) -> Unit = { current ->
            when (current) {
                Tab.HOME -> HomeScreen(catalog, nav, onBrowse = { tab = Tab.LIBRARY })
                Tab.LIBRARY -> LibraryScreen(catalog, nav)
                Tab.SEARCH -> SearchScreen(catalog, nav)
                Tab.SETTINGS -> SettingsScreen(nav)
            }
        }
        if (Device.lowRam) content(tab)
        else Crossfade(tab, animationSpec = tween(Motion.fast), label = "tab", content = content)
        if (scrim > 0f) {
            Box(
                Modifier.fillMaxHeight().width(520.dp).graphicsLayer { alpha = scrim }
                    .background(Brush.horizontalGradient(listOf(FluxColors.scrim(0.96f), FluxColors.scrim(0.7f), Color.Transparent))),
            )
        }
        Column(
            Modifier
                .fillMaxHeight()
                .width(width)
                .padding(top = 36.dp)
                .onFocusChanged { railFocused = it.hasFocus }
                .focusRestorer(selected)
                .focusGroup(),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Tab.entries.forEach { item ->
                RailItem(
                    icon = item.icon,
                    label = item.label,
                    selected = item == tab,
                    expanded = railFocused,
                    badge = item == Tab.SETTINGS && app.flux.tv.core.Updater.ready != null,
                    modifier = if (item == tab) Modifier.focusRequester(selected) else Modifier,
                    onClick = { tab = item },
                )
            }
        }
    }
}

val RailWidth = 72.dp

@Composable
private fun RailItem(icon: Int, label: String, selected: Boolean, expanded: Boolean, badge: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = modifier.padding(start = 14.dp, end = 14.dp).height(44.dp).fillMaxWidth(),
        shape = ClickableSurfaceDefaults.shape(CircleShape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = Color.Transparent,
            contentColor = if (selected) FluxColors.Ink else FluxColors.Muted,
            focusedContainerColor = FluxColors.Ink,
            focusedContentColor = FluxColors.Background,
            pressedContainerColor = FluxColors.Ink,
            pressedContentColor = FluxColors.Background,
        ),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1f, pressedScale = 0.96f),
    ) {
        Row(Modifier.fillMaxSize().padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Box {
                Icon(painterResource(icon), label, Modifier.size(24.dp))
                // An update is downloaded and waiting in Settings.
                if (badge) Box(Modifier.align(Alignment.TopEnd).size(8.dp).background(FluxColors.Danger, CircleShape))
            }
            val name = @Composable {
                Text(
                    label,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                    maxLines = 1,
                    modifier = Modifier.padding(start = 14.dp),
                )
            }
            // Low-memory devices snap the rail open, so the labels snap with it.
            if (Device.lowRam) {
                if (expanded) name()
            } else {
                AnimatedVisibility(expanded, enter = fadeIn(tween(Motion.enter)), exit = fadeOut(tween(Motion.exit))) { name() }
            }
        }
    }
}
