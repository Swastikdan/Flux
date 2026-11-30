package app.flux.tv.ui.screens

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.flux.tv.core.Device
import app.flux.tv.ui.Backdrop

// Loading placeholders that mirror the real TV layouts box for box: the same
// paddings, card widths, gaps and text line heights as Home, Detail and the
// poster grid, so content replaces them in place without the page jumping.

private val BlockColor = Color(0xFF262626)
private val BlockShape = RoundedCornerShape(6.dp)

/** A soft pulse shared by every block; static on low-RAM TVs. */
@Composable
private fun Modifier.pulse(): Modifier {
    if (Device.lowRam) return this
    val transition = rememberInfiniteTransition(label = "skeleton")
    val alpha by transition.animateFloat(
        0.55f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "skeleton-alpha",
    )
    return graphicsLayer { this.alpha = alpha }
}

@Composable
private fun Block(modifier: Modifier, shape: Shape = BlockShape) {
    Box(modifier.clip(shape).background(BlockColor))
}

/** A text line of [lineHeight] with a block of [barHeight] centred in it. */
@Composable
private fun Line(width: Dp, lineHeight: Dp, barHeight: Dp, modifier: Modifier = Modifier) {
    Box(modifier.height(lineHeight), contentAlignment = Alignment.CenterStart) {
        Block(Modifier.width(width).height(barHeight), RoundedCornerShape(4.dp))
    }
}

/** `MediaCard` at rest: 5dp inset, artwork, then title and subtitle lines. */
@Composable
private fun CardSkeleton(wide: Boolean, width: Dp?) {
    Column(
        (if (width != null) Modifier.width(width) else Modifier.fillMaxWidth()).padding(5.dp),
    ) {
        Block(
            Modifier.fillMaxWidth().aspectRatio(if (wide) 16f / 9f else 2f / 3f),
            RoundedCornerShape(7.dp),
        )
        Spacer(Modifier.height(6.dp))
        // labelLarge / titleSmall title (20sp line), labelSmall / bodySmall subtitle (16sp line).
        Line(if (wide) 140.dp else 72.dp, 20.dp, 12.dp)
        Line(if (wide) 90.dp else 40.dp, 16.dp, 9.dp)
    }
}

/** `RowHeader`: a titleMedium line (24sp). */
@Composable
private fun RowHeaderSkeleton(width: Dp, modifier: Modifier = Modifier) {
    Line(width, 24.dp, 15.dp, modifier)
}

/** Home: the hero copy (logo, meta line, two-line synopsis) over the rows. */
@Composable
fun HomeSkeleton() {
    Box(Modifier.fillMaxSize()) {
        Backdrop(null)
        Column(Modifier.fillMaxSize().padding(start = RailWidth + 8.dp).pulse()) {
            Column(Modifier.height(248.dp).padding(start = 12.dp, top = 40.dp)) {
                Block(Modifier.height(88.dp).width(300.dp), RoundedCornerShape(8.dp))
                Spacer(Modifier.height(12.dp))
                Line(220.dp, 20.dp, 13.dp)
                Spacer(Modifier.height(8.dp))
                Line(480.dp, 24.dp, 14.dp)
                Line(320.dp, 24.dp, 14.dp)
            }
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                listOf(true, false).forEach { wide ->
                    Column {
                        RowHeaderSkeleton(if (wide) 170.dp else 130.dp, Modifier.padding(start = 12.dp, bottom = 4.dp))
                        Row(
                            Modifier.padding(PaddingValues(horizontal = 12.dp, vertical = 8.dp)),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            repeat(if (wide) 5 else 9) { CardSkeleton(wide, if (wide) 216.dp else 112.dp) }
                        }
                    }
                }
            }
        }
    }
}

/** Detail header (logo, meta, three synopsis lines, action pills) and one season row. */
@Composable
fun DetailSkeleton() {
    Column(Modifier.fillMaxSize().pulse()) {
        Column(Modifier.padding(start = 40.dp, top = 40.dp, bottom = 18.dp)) {
            Block(Modifier.height(110.dp).width(374.dp), RoundedCornerShape(8.dp))
            Spacer(Modifier.height(12.dp))
            Line(260.dp, 20.dp, 13.dp)
            Spacer(Modifier.height(10.dp))
            Line(590.dp, 24.dp, 14.dp)
            Line(560.dp, 24.dp, 14.dp)
            Line(380.dp, 24.dp, 14.dp)
            Spacer(Modifier.height(20.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Block(Modifier.height(44.dp).width(120.dp), CircleShape)
                Block(Modifier.height(44.dp).width(44.dp), CircleShape)
                Block(Modifier.height(44.dp).width(44.dp), CircleShape)
            }
        }
        SeasonRowSkeleton(header = true)
    }
}

/** A season's episode cards while they load (the header is drawn by the caller unless [header]). */
@Composable
fun SeasonRowSkeleton(header: Boolean = false) {
    Column(Modifier.pulse()) {
        if (header) RowHeaderSkeleton(110.dp, Modifier.padding(start = 40.dp, bottom = 4.dp))
        Row(
            Modifier.padding(PaddingValues(horizontal = 40.dp, vertical = 8.dp)),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            repeat(5) { CardSkeleton(wide = true, width = 216.dp) }
        }
    }
}

/** `PosterGrid`: six fixed columns with the same paddings and 14dp gaps. */
@Composable
fun PosterGridSkeleton(count: Int = 18) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(6),
        modifier = Modifier.fillMaxSize().pulse(),
        contentPadding = PaddingValues(start = 12.dp, end = 24.dp, top = 8.dp, bottom = 32.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        userScrollEnabled = false,
    ) {
        items(count) { CardSkeleton(wide = false, width = null) }
    }
}
