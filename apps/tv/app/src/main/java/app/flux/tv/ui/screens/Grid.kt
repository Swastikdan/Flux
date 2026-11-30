package app.flux.tv.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.flux.tv.model.Card
import app.flux.tv.ui.MediaCard

/** Poster grid shared by Library and Search; [onNearEnd] drives paging. */
@Composable
fun PosterGrid(
    items: List<Card>,
    state: LazyGridState,
    onClick: (Card) -> Unit,
    modifier: Modifier = Modifier,
    firstModifier: Modifier = Modifier,
    onNearEnd: () -> Unit = {},
) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(6),
        state = state,
        modifier = modifier,
        contentPadding = PaddingValues(start = 12.dp, end = 24.dp, top = 8.dp, bottom = 32.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        itemsIndexed(items, key = { _, card -> card.key }) { index, card ->
            if (index >= items.size - 12) onNearEnd()
            MediaCard(
                card = card,
                wide = false,
                width = null,
                onClick = { onClick(card) },
                modifier = if (index == 0) firstModifier else Modifier,
            )
        }
    }
}
