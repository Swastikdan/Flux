package app.flux.tv.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.Flux
import app.flux.tv.model.Card
import app.flux.tv.model.Catalog
import app.flux.tv.model.Home
import app.flux.tv.model.metaLine
import app.flux.tv.ui.Backdrop
import app.flux.tv.ui.ErrorView
import app.flux.tv.ui.Loading
import app.flux.tv.ui.MediaCard
import app.flux.tv.ui.MetaLine
import app.flux.tv.ui.PillButton
import app.flux.tv.ui.reveal
import app.flux.tv.R
import app.flux.tv.ui.Motion
import androidx.compose.ui.graphics.Color
import app.flux.tv.ui.RowHeader
import app.flux.tv.ui.TitleArt
import app.flux.tv.ui.rememberStartPivot
import kotlinx.coroutines.delay

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(catalog: Catalog, nav: Nav, onBrowse: () -> Unit) {
    var home by remember(catalog) { mutableStateOf(Flux.homeCache) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }

    LaunchedEffect(catalog, attempt) {
        if (home != null && !Flux.homeStale) return@LaunchedEffect
        try {
            val fresh = catalog.home()
            Flux.homeCache = fresh
            Flux.homeStale = false
            home = fresh
        } catch (failure: Exception) {
            if (home == null) error = failure.message ?: "Could not load Home."
        }
    }

    val current = home
    when {
        current != null && current.rows.isEmpty() -> EmptyHome(onBrowse)
        current != null -> HomeContent(current, nav)
        error != null -> ErrorView(error!!, { error = null; attempt++ }, Modifier.padding(start = RailWidth))
        else -> Loading()
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HomeContent(home: Home, nav: Nav) {
    var focused by remember { mutableStateOf<Card?>(null) }
    var restoreKey by rememberSaveable { mutableStateOf<String?>(null) }
    // Wait for the D-pad to settle before swapping the hero; each swap decodes a backdrop.
    val hero by produceState(focused ?: home.featured, focused) {
        delay(if (value == null) 0 else 280)
        value = focused ?: home.featured
    }
    val listState = rememberLazyListState()
    val initial = remember { FocusRequester() }
    val targetKey = restoreKey ?: home.rows.firstOrNull()?.items?.firstOrNull()?.key
    val pivot = rememberStartPivot(12.dp)
    // Focused card sits just under its row title, so the active row is always the top one.
    val rowPivot = rememberStartPivot(44.dp)

    Box(Modifier.fillMaxSize()) {
        Backdrop(hero?.backdrop)
        Column(Modifier.fillMaxSize().padding(start = RailWidth + 8.dp)) {
            AnimatedContent(
                targetState = hero,
                contentKey = { it?.key },
                transitionSpec = {
                    (fadeIn(tween(Motion.enter, easing = Motion.EaseOut)) + slideInHorizontally(tween(Motion.enter, easing = Motion.EaseOut)) { it / 40 })
                        .togetherWith(fadeOut(tween(Motion.exit)))
                },
                label = "hero",
            ) { card -> Box(Modifier.height(HeroHeight)) { card?.let { HeroInfo(it) } } }
            CompositionLocalProvider(LocalBringIntoViewSpec provides rowPivot) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    contentPadding = PaddingValues(bottom = 200.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    itemsIndexed(home.rows, key = { _, row -> row.title }) { _, row ->
                        Column {
                            RowHeader(row.title, row.icon, Modifier.padding(start = 12.dp, bottom = 4.dp))
                            CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
                                LazyRow(
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    itemsIndexed(row.items, key = { _, card -> card.key }) { _, card ->
                                        MediaCard(
                                            card = card,
                                            wide = row.wide,
                                            width = if (row.wide) 216.dp else 112.dp,
                                            onClick = { nav.open(card) },
                                            onFocus = { focused = card; restoreKey = card.key },
                                            modifier = if (card.key == targetKey) Modifier.focusRequester(initial) else Modifier,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    LaunchedEffect(Unit) { runCatching { initial.requestFocus() } }
}

private val HeroHeight = 248.dp

@Composable
private fun HeroInfo(card: Card) {
    Column(Modifier.height(HeroHeight).padding(start = 12.dp, top = 40.dp)) {
        TitleArt(card, 88.dp)
        Spacer(Modifier.height(12.dp))
        MetaLine(card.metaLine())
        // A two-line synopsis keeps the hero calm; the full text lives on the title page.
        card.overview?.let {
            Spacer(Modifier.height(8.dp))
            Text(
                it,
                style = MaterialTheme.typography.bodyLarge,
                color = Color(0xE6FFFFFF),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.width(500.dp),
            )
        }
    }
}

/** Fresh libraries (or titles still waiting for a match) have no Home rows yet. */
@Composable
private fun EmptyHome(onBrowse: () -> Unit) {
    val focus = remember { FocusRequester() }
    Column(
        Modifier.fillMaxSize().padding(start = RailWidth + 20.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
    ) {
        Text("Nothing on Home yet", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.reveal())
        Spacer(Modifier.height(20.dp))
        PillButton(R.drawable.ic_library, "Browse library", onBrowse, Modifier.focusRequester(focus).reveal(80))
    }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
}
