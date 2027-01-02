package app.flux.tv.ui.screens

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import app.flux.tv.model.Card
import app.flux.tv.model.Catalog
import app.flux.tv.ui.FluxColors
import app.flux.tv.ui.TvTextField
import kotlinx.coroutines.delay

@Composable
fun SearchScreen(catalog: Catalog, nav: Nav) {
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Card>?>(null) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val field = remember { FocusRequester() }
    val firstResult = remember { FocusRequester() }
    val gridState = rememberLazyGridState()

    LaunchedEffect(catalog, query) {
        val text = query.trim()
        if (text.length < 2) {
            results = null
            error = null
            loading = false
            return@LaunchedEffect
        }
        delay(400)
        loading = true
        error = null
        try {
            results = catalog.search(text)
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure.message ?: "Search failed. Edit your search to try again."
        } finally {
            loading = false
        }
    }

    Column(Modifier.fillMaxSize().padding(start = RailWidth + 8.dp, top = 24.dp)) {
        TvTextField(
            query, { query = it }, "Search",
            Modifier.padding(start = 12.dp, bottom = 12.dp).width(480.dp).focusRequester(field),
            imeAction = ImeAction.Search,
            onSubmit = { if (!results.isNullOrEmpty()) runCatching { firstResult.requestFocus() } },
        )
        Box(Modifier.weight(1f)) {
            val list = results
            when {
                error != null -> Message(error!!)
                loading && list == null -> PosterGridSkeleton()
                list != null && list.isEmpty() -> Message("No results")
                list != null -> PosterGrid(list, gridState, nav::open, firstModifier = Modifier.focusRequester(firstResult))
            }
        }
    }
    LaunchedEffect(Unit) { if (results == null) runCatching { field.requestFocus() } }
}

@Composable
private fun Message(text: String) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(text, style = MaterialTheme.typography.titleMedium, color = FluxColors.Muted)
    }
}
