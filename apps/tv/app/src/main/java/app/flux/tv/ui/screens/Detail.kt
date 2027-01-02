package app.flux.tv.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.Flux
import app.flux.tv.R
import app.flux.tv.model.Card
import app.flux.tv.model.Catalog
import app.flux.tv.model.Detail
import app.flux.tv.model.Ref
import app.flux.tv.model.RowIcon
import app.flux.tv.model.Season
import app.flux.tv.ui.Backdrop
import app.flux.tv.ui.ErrorView
import app.flux.tv.ui.MediaCard
import app.flux.tv.ui.MetaLine
import app.flux.tv.ui.PillButton
import app.flux.tv.ui.RowHeader
import app.flux.tv.ui.TitleArt
import app.flux.tv.ui.rememberStartPivot
import app.flux.tv.ui.reveal
import kotlinx.coroutines.launch

@Composable
fun DetailScreen(card: Card, nav: Nav) {
    val catalog = Flux.catalog ?: return
    var detail by remember(card.key) { mutableStateOf<Detail?>(null) }
    var error by remember(card.key) { mutableStateOf<String?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    // The same title on several servers (or online too): the viewer picks which copy plays.
    val copies = remember(card.key) { listOf(card) + card.alternates }
    var chosen by remember(card.key) { mutableStateOf(card) }

    // Reload on every return to this screen so progress and the Play target stay current.
    LaunchedEffect(chosen, revision) {
        try {
            detail = catalog.detail(chosen)
            error = null
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            if (detail == null) error = failure.message ?: "Could not load this title."
        }
    }

    val current = detail
    Box(Modifier.fillMaxSize()) {
        Backdrop(current?.card?.backdrop ?: card.backdrop)
        when {
            current != null -> DetailContent(
                catalog, current, nav, onChanged = { revision++ },
                copies = copies, chosen = chosen, onChoose = { chosen = it },
            )
            error != null -> ErrorView(error!!, { error = null; revision++ }, retryLabel = "Reload title")
            else -> DetailSkeleton()
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun DetailContent(
    catalog: Catalog,
    detail: Detail,
    nav: Nav,
    onChanged: () -> Unit,
    copies: List<Card>,
    chosen: Card,
    onChoose: (Card) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val playFocus = remember { FocusRequester() }
    var watched by remember(detail) { mutableStateOf(detail.watched) }
    var watchlist by remember(detail) { mutableStateOf(detail.watchlist) }
    val seasonPivot = rememberSeasonPivot()
    var onActions by remember { mutableStateOf(true) }

    CompositionLocalProvider(LocalBringIntoViewSpec provides seasonPivot) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 220.dp),
        ) {
            item(key = "header") {
                Column(
                    Modifier
                        .padding(start = 40.dp, top = 40.dp, bottom = 18.dp)
                        // Returning to the actions brings the whole header (logo included) back.
                        .onFocusChanged {
                            onActions = it.hasFocus
                            if (it.hasFocus) scope.launch { listState.animateScrollToItem(0) }
                        },
                ) {
                    Box(Modifier.reveal()) { TitleArt(detail.card, 110.dp) }
                    Spacer(Modifier.height(12.dp))
                    Box(Modifier.reveal(60)) { MetaLine(detail.meta) }
                    detail.card.overview?.let {
                        Spacer(Modifier.height(10.dp))
                        Text(
                            it,
                            style = MaterialTheme.typography.bodyLarge,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.width(600.dp).reveal(100),
                        )
                    }
                    Spacer(Modifier.height(20.dp))
                    Row(Modifier.reveal(140), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        detail.play?.let { play ->
                            PillButton(R.drawable.ic_play, play.label, { nav.play(play.target) }, Modifier.focusRequester(playFocus))
                        }
                        watched?.let { on ->
                            PillButton(R.drawable.ic_check, null, {
                                watched = !on
                                scope.launch {
                                    runCatching { catalog.setWatched(detail, !on) }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }
                                        .onSuccess { Flux.homeStale = true; onChanged() }
                                        .onFailure { watched = on }
                                }
                            }, active = on, contentDescription = if (on) "Mark unwatched" else "Mark watched")
                        }
                        watchlist?.let { on ->
                            PillButton(if (on) R.drawable.ic_bookmark else R.drawable.ic_add, null, {
                                watchlist = !on
                                scope.launch {
                                    runCatching { catalog.setWatchlist(detail, !on) }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }
                                        .onSuccess { Flux.homeStale = true }
                                        .onFailure { watchlist = on }
                                }
                            }, active = on, contentDescription = if (on) "Remove from my list" else "Add to my list")
                        }
                    }
                    if (copies.size > 1) {
                        Spacer(Modifier.height(12.dp))
                        Row(Modifier.reveal(180), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            copies.forEach { copy ->
                                PillButton(null, copy.source ?: if (copy.ref is Ref.Online) "Online" else "Server", { onChoose(copy) }, active = copy === chosen)
                            }
                        }
                    }
                }
            }
            itemsIndexed(detail.seasons, key = { _, season -> "season:${season.number}" }) { _, season ->
                SeasonRow(catalog, detail, season, nav, Modifier)
            }
            if (detail.more.isNotEmpty()) item(key = "more") { MoreRow(detail.more, nav) }
        }
    }
    LaunchedEffect(Unit) { runCatching { playFocus.requestFocus() } }
    // Back from a season or "More like this" returns to the Play button before leaving.
    BackHandler(enabled = !onActions) {
        scope.launch {
            listState.scrollToItem(0)
            runCatching { playFocus.requestFocus() }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SeasonRow(catalog: Catalog, detail: Detail, season: Season, nav: Nav, modifier: Modifier) {
    val episodes by produceState<List<Card>?>(null, detail, season.number) {
        value = runCatching { catalog.episodes(detail, season.number) }.onFailure { if (it is kotlinx.coroutines.CancellationException) throw it }.getOrDefault(emptyList())
    }
    val rowState = rememberLazyListState()
    val pivot = rememberStartPivot(40.dp)
    val list = episodes

    LaunchedEffect(list) {
        val index = list?.indexOfFirst { it.key == detail.focusEpisode } ?: -1
        if (index > 0) rowState.scrollToItem(index)
    }

    Column(modifier.padding(bottom = 14.dp)) {
        RowHeader(season.name, RowIcon.NONE, Modifier.padding(start = 40.dp, bottom = 4.dp))
        if (list == null) {
            SeasonRowSkeleton()
        } else if (list.isNotEmpty()) {
            CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
                LazyRow(
                    state = rowState,
                    contentPadding = PaddingValues(horizontal = 40.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    itemsIndexed(list, key = { _, card -> card.key }) { _, episode ->
                        MediaCard(
                            card = episode,
                            wide = true,
                            width = 216.dp,
                            onClick = { catalog.playTarget(episode)?.let(nav::play) },
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MoreRow(cards: List<Card>, nav: Nav) {
    Column(Modifier.padding(bottom = 14.dp)) {
        RowHeader("More like this", RowIcon.NONE, Modifier.padding(start = 40.dp, bottom = 4.dp))
        CompositionLocalProvider(LocalBringIntoViewSpec provides rememberStartPivot(40.dp)) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 40.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                itemsIndexed(cards, key = { _, card -> card.key }) { _, card ->
                    MediaCard(card = card, wide = false, width = 112.dp, onClick = { nav.open(card) })
                }
            }
        }
    }
}

/**
 * The header and first season stay on screen together (like the design); deeper
 * seasons scroll up until their row sits under its title.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun rememberSeasonPivot(): androidx.compose.foundation.gestures.BringIntoViewSpec {
    val title = with(androidx.compose.ui.platform.LocalDensity.current) { 44.dp.toPx() }
    return remember(title) {
        object : androidx.compose.foundation.gestures.BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
                val bottom = offset + size
                return when {
                    offset >= 0 && bottom <= containerSize -> 0f
                    // Moving down: scroll just enough, unless that would leave the row title off screen.
                    offset >= 0 -> minOf(bottom - containerSize + title / 2, offset - title)
                    else -> offset - title
                }
            }
        }
    }
}
