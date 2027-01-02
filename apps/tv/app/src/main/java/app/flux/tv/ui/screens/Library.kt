package app.flux.tv.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import app.flux.tv.R
import app.flux.tv.model.Card
import app.flux.tv.model.Catalog
import app.flux.tv.model.Kind
import app.flux.tv.ui.ErrorView
import app.flux.tv.ui.PillButton

@Composable
fun LibraryScreen(catalog: Catalog, nav: Nav) {
    var kind by rememberSaveable { mutableStateOf(Kind.MOVIE) }
    var sortIndex by rememberSaveable { mutableIntStateOf(0) }
    val sort = catalog.sorts[sortIndex % catalog.sorts.size]
    val items = remember(catalog, kind, sort) { mutableStateListOf<Card>() }
    var page by remember(catalog, kind, sort) { mutableIntStateOf(0) }
    var loading by remember(catalog, kind, sort) { mutableStateOf(true) }
    var end by remember(catalog, kind, sort) { mutableStateOf(false) }
    var error by remember(catalog, kind, sort) { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val gridState = rememberLazyGridState()
    val firstChip = remember { FocusRequester() }

    LaunchedEffect(catalog, kind, sort, page, attempt) {
        loading = true
        try {
            val next = catalog.browse(kind, sort, page)
            val known = items.mapTo(HashSet()) { it.key }
            items += next.filter { known.add(it.key) }
            if (next.isEmpty()) end = true
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure.message ?: "Could not load the library."
        } finally {
            loading = false
        }
    }

    Column(Modifier.fillMaxSize().padding(start = RailWidth + 8.dp, top = 24.dp)) {
        Row(Modifier.padding(start = 12.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PillButton(null, "Movies", { kind = Kind.MOVIE }, Modifier.focusRequester(firstChip), active = kind == Kind.MOVIE)
            PillButton(null, "TV Shows", { kind = Kind.SERIES }, active = kind == Kind.SERIES)
            PillButton(R.drawable.ic_tune, sort.label, { sortIndex = (sortIndex + 1) % catalog.sorts.size })
        }
        Box(Modifier.weight(1f)) {
            when {
                error != null -> ErrorView(error!!, { error = null; end = false; attempt++ }, retryLabel = "Reload library")
                items.isEmpty() && loading -> PosterGridSkeleton()
                else -> PosterGrid(
                    items = items,
                    state = gridState,
                    onClick = nav::open,
                    onNearEnd = { if (!loading && !end && error == null) { loading = true; page++ } },
                )
            }
        }
    }
    LaunchedEffect(Unit) { runCatching { firstChip.requestFocus() } }
}
