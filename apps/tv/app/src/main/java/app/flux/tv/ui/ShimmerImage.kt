package app.flux.tv.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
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
    val transition = rememberInfiniteTransition(label = "shimmer")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(1400, easing = LinearEasing), RepeatMode.Restart),
        label = "shimmer-progress",
    )
    Box(modifier.shimmer { progress })
}

/**
 * Remote artwork that shows a shimmer until Coil has fully loaded and decoded
 * the image, then fades the whole picture in at once. With [shimmer] off (for
 * logos and other cut-outs) the space simply stays empty until it is ready.
 */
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
    val alpha = remember(model) { Animatable(0f) }
    val success = state is AsyncImagePainter.State.Success
    LaunchedEffect(model, success) {
        if (success) alpha.animateTo(1f, tween(Motion.enter, easing = Motion.EaseOut)) else alpha.snapTo(0f)
    }
    Box(modifier) {
        val loading = model != null && state !is AsyncImagePainter.State.Error
        if (shimmer && loading && alpha.value < 1f) ShimmerBox(Modifier.matchParentSize())
        if (!loading && fallback != null) {
            fallback()
            return@Box
        }
        AsyncImage(
            model = model,
            contentDescription = contentDescription,
            contentScale = contentScale,
            alignment = alignment,
            onState = { state = it },
            modifier = Modifier.fillMaxSize().graphicsLayer { this.alpha = alpha.value },
        )
    }
}
