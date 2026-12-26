package app.flux.tv.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import app.flux.tv.core.Device
import coil.compose.AsyncImage
import coil.compose.AsyncImagePainter

private val ShimmerBase = Color(0xFF1A1A1A)
private val ShimmerHighlight = Color(0xFF2C2C2C)

/** A sweeping highlight over the placeholder colour, used while artwork loads. */
fun Modifier.shimmer(progress: () -> Float): Modifier = drawBehind {
    drawRect(ShimmerBase)
    val band = size.width * 0.6f
    val x = -band + (size.width + band * 2) * progress()
    drawRect(
        Brush.linearGradient(
            0f to Color.Transparent,
            0.5f to ShimmerHighlight,
            1f to Color.Transparent,
            start = Offset(x - band, 0f),
            end = Offset(x + band, size.height * 0.25f),
        ),
    )
}

/** Full-size shimmer block. */
@Composable
fun ShimmerBox(modifier: Modifier = Modifier) {
    if (Device.lowRam) {
        Box(modifier.background(ShimmerBase))
        return
    }
    val transition = rememberInfiniteTransition(label = "shimmer")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Restart),
        label = "shimmer-progress",
    )
    Box(modifier.shimmer { progress })
}

/** Coil handles the fade and skips it for memory hits and low-RAM devices. */
@Composable
fun ShimmerImage(
    model: Any?,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    alignment: Alignment = Alignment.Center,
    shimmer: Boolean = true,
    /** Drawn instead when there is no artwork or it fails to load. */
    fallback: (@Composable () -> Unit)? = null,
) {
    var state by remember(model) { mutableStateOf<AsyncImagePainter.State>(AsyncImagePainter.State.Empty) }
    Box(modifier) {
        if (model == null || state is AsyncImagePainter.State.Error) {
            fallback?.invoke()
            return@Box
        }
        if (shimmer && state !is AsyncImagePainter.State.Success) {
            ShimmerBox(Modifier.matchParentSize())
        }
        AsyncImage(
            model = model,
            contentDescription = contentDescription,
            contentScale = contentScale,
            alignment = alignment,
            onState = { state = it },
            modifier = Modifier.fillMaxSize(),
        )
    }
}
