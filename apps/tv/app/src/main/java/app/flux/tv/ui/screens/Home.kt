package app.flux.tv.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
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
import androidx.compose.runtime.key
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
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.lifecycle.Lifecycle
import app.flux.tv.Flux
import app.flux.tv.core.AppMode
import app.flux.tv.model.PlayTarget
import app.flux.tv.core.Device
import app.flux.tv.model.Ref
import app.flux.tv.model.Row
import app.flux.tv.model.RowIcon
import app.flux.tv.server.ServerCatalog
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import app.flux.tv.model.Card
import app.flux.tv.model.Catalog
import app.flux.tv.model.Home
import app.flux.tv.model.metaLine
import app.flux.tv.ui.Backdrop
import app.flux.tv.ui.ErrorView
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
import kotlinx.coroutines.launch
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.withTimeoutOrNull

private const val RESUME_ROW = "Resume on TV"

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
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            if (home == null) error = failure.message ?: "Could not load Home."
        }
    }

    var resume by remember(catalog) { mutableStateOf(emptyList<Card>()) }
    val lifecycle = (LocalActivity.current as? ComponentActivity)?.lifecycle
    LaunchedEffect(catalog, lifecycle) {
        if (!Flux.prefs.handoff || Flux.mode == AppMode.ONLINE || lifecycle == null) return@LaunchedEffect
        val servers = Flux.servers.map(::ServerCatalog)
        while (true) {
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                resume = servers.map { server ->
                    async {
                        runCatching { server.handoff() }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }.getOrNull()?.copy(
                            source = server.session.name.takeIf { servers.size > 1 },
                        )
                    }
                }.awaitAll().filterNotNull()
            }
            delay(4_000)
        }
    }

    val current = home?.let { base ->
        if (resume.isEmpty()) base else {
            val rows = base.rows.mapNotNull { row ->
                if (row.icon != RowIcon.CONTINUE) return@mapNotNull row
                val remaining = row.items.filterNot { item -> resume.any { it.key == item.key } }
                if (remaining.isEmpty()) null else row.copy(items = remaining)
            }
            base.copy(rows = listOf(Row(RESUME_ROW, resume, true, RowIcon.CONTINUE)) + rows)
        }
    }
    when {
        current != null && current.rows.isEmpty() -> EmptyHome(onBrowse)
        current != null -> HomeContent(catalog, current, nav)
        error != null -> ErrorView(error!!, { error = null; attempt++ }, Modifier.padding(start = RailWidth), retryLabel = "Reload Home")
        else -> HomeSkeleton()
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HomeContent(catalog: Catalog, home: Home, nav: Nav) {
    var focused by remember { mutableStateOf<Card?>(null) }
    var restoreKey by rememberSaveable { mutableStateOf<String?>(null) }
    val logos = remember { HashMap<String, Card>() }
    // Wait for the D-pad to settle before swapping the hero; each swap decodes a backdrop.
    // List cards carry no title logo or synopsis, so the settled card is filled in from its detail.
    val hero by produceState(focused ?: home.featured, focused) {
        delay(if (value == null) 0 else 280)
        val card = focused ?: home.featured
        value = card?.let { logos[it.key] ?: withTimeoutOrNull(900) { enrich(catalog, it) }?.also { rich -> logos[it.key] = rich } ?: it }
    }
    val listState = rememberLazyListState()
    val initial = remember { FocusRequester() }
    val targetKey = restoreKey ?: home.rows.firstOrNull()?.items?.firstOrNull()?.key
    val top = remember { FocusRequester() }
    val firstRow = rememberLazyListState()
    val firstKey = home.rows.firstOrNull()?.items?.firstOrNull()?.key
    val scope = rememberCoroutineScope()
    // Back from deep in Home returns to the first card; a second Back leaves the app.
    BackHandler(enabled = focused != null && focused?.key != firstKey) {
        scope.launch {
            listState.scrollToItem(0)
            firstRow.scrollToItem(0)
            runCatching { top.requestFocus() }
        }
    }
    val pivot = rememberStartPivot(12.dp)
    // Focused card sits just under its row title, so the active row is always the top one.
    val rowPivot = rememberStartPivot(44.dp)

    Box(Modifier.fillMaxSize()) {
        Backdrop(hero?.backdrop)
        Column(Modifier.fillMaxSize().padding(start = RailWidth + 8.dp)) {
            val info = @Composable { card: Card? -> Box(Modifier.height(HeroHeight)) { card?.let { HeroInfo(it) } } }
            if (Device.lowRam) {
                key(hero?.key) { info(hero) }
            } else {
                AnimatedContent(
                    targetState = hero,
                    contentKey = { it?.key },
                    transitionSpec = { fadeIn(tween(Motion.enter, easing = Motion.EaseOut)).togetherWith(fadeOut(tween(Motion.exit))) },
                    label = "hero",
                ) { card -> info(card) }
            }
            CompositionLocalProvider(LocalBringIntoViewSpec provides rowPivot) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    contentPadding = PaddingValues(bottom = 200.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    itemsIndexed(home.rows, key = { _, row -> row.title }) { rowIndex, row ->
                        Column {
                            RowHeader(row.title, row.icon, Modifier.padding(start = 12.dp, bottom = 4.dp))
                            CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
                                LazyRow(
                                    state = if (rowIndex == 0) firstRow else rememberLazyListState(),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    itemsIndexed(row.items, key = { _, card -> card.key }) { _, card ->
                                        MediaCard(
                                            card = card,
                                            wide = row.wide,
                                            width = if (row.wide) 216.dp else 112.dp,
                                            onClick = {
                                                val ref = card.ref as? Ref.Server
                                                if (row.title == RESUME_ROW && ref?.fileId != null) {
                                                    nav.play(PlayTarget.Server(ref.server, ref.fileId))
                                                } else nav.open(card)
                                            },
                                            onFocus = { focused = card; restoreKey = card.key },
                                            modifier = (if (card.key == targetKey) Modifier.focusRequester(initial) else Modifier)
                                                .then(if (card.key == firstKey) Modifier.focusRequester(top) else Modifier),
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

private suspend fun enrich(catalog: Catalog, card: Card): Card {
    if (card.logo != null && card.overview != null) return card
    val full = runCatching { catalog.detail(card).card }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }.getOrNull() ?: return card
    return card.copy(
        logo = card.logo ?: full.logo,
        overview = card.overview ?: full.overview,
        rating = card.rating ?: full.rating,
        year = card.year ?: full.year,
    )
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
