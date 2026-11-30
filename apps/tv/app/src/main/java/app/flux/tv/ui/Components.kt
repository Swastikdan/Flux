package app.flux.tv.ui

import androidx.annotation.DrawableRes
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldDecorator
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import app.flux.tv.R
import app.flux.tv.core.Device
import app.flux.tv.model.Card
import app.flux.tv.model.RowIcon
import coil.compose.AsyncImage

private val CardShape = RoundedCornerShape(10.dp)

/** Poster or 16:9 card with the white focus frame from the design. */
@Composable
fun MediaCard(
    card: Card,
    wide: Boolean,
    width: Dp?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onFocus: () -> Unit = {},
) {
    Surface(
        onClick = onClick,
        modifier = modifier
            .then(if (width != null) Modifier.width(width) else Modifier.fillMaxWidth())
            .onFocusChanged { if (it.isFocused) onFocus() },
        shape = ClickableSurfaceDefaults.shape(CardShape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = Color.Transparent,
            contentColor = Color.White,
            focusedContainerColor = Color(0xCC111111),
            focusedContentColor = Color.White,
            pressedContainerColor = Color(0xCC111111),
            pressedContentColor = Color.White,
        ),
        border = ClickableSurfaceDefaults.border(
            focusedBorder = Border(BorderStroke(3.dp, Color.White), shape = CardShape),
        ),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1.04f),
    ) {
        Column(Modifier.padding(5.dp)) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .aspectRatio(if (wide) 16f / 9f else 2f / 3f)
                    .clip(RoundedCornerShape(7.dp))
                    .background(FluxColors.Placeholder),
            ) {
                AsyncImage(
                    model = if (wide) card.wide ?: card.backdrop else card.poster,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
                if (!wide && card.poster == null) {
                    Text(
                        card.title,
                        style = MaterialTheme.typography.titleSmall,
                        modifier = Modifier.align(Alignment.Center).padding(8.dp),
                    )
                }
                card.progress?.let { ProgressLine(it, Modifier.align(Alignment.BottomStart)) }
            }
            if (wide) {
                Text(
                    card.title,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 6.dp),
                )
                card.subtitle?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = FluxColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            } else {
                Text(
                    card.title,
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 6.dp),
                )
                card.subtitle?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = FluxColors.Muted, maxLines = 1) }
            }
        }
    }
}

@Composable
fun ProgressLine(fraction: Float, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(3.dp).background(Color(0x66000000))) {
        Box(Modifier.fillMaxWidth(fraction.coerceIn(0.02f, 1f)).fillMaxHeight().background(Color.White))
    }
}

@Composable
fun RowHeader(title: String, icon: RowIcon, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        val res = when (icon) {
            RowIcon.CONTINUE -> R.drawable.ic_play_circle
            RowIcon.RECENT -> R.drawable.ic_history
            RowIcon.NONE -> null
        }
        if (res != null) {
            Icon(painterResource(res), null, Modifier.size(18.dp), tint = Color.White)
            Spacer(Modifier.width(8.dp))
        }
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
    }
}

/** Full-screen artwork with the left and bottom scrims used on Home and Detail. */
@Composable
fun Backdrop(url: String?) {
    Box(Modifier.fillMaxSize().background(FluxColors.Background)) {
        if (Device.lowRam) {
            AsyncImage(url, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            Crossfade(url, animationSpec = tween(Motion.enter * 2, easing = Motion.EaseOut), label = "backdrop") { current ->
                AsyncImage(current, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
        }
        Box(
            Modifier.fillMaxSize().background(
                Brush.horizontalGradient(0f to Color(0xF2000000), 0.45f to Color(0x99000000), 0.8f to Color.Transparent),
            ),
        )
        Box(
            Modifier.fillMaxSize().background(
                Brush.verticalGradient(0.35f to Color.Transparent, 0.75f to Color(0xCC000000), 1f to Color.Black),
            ),
        )
    }
}

/** Logo artwork when available, else the title in large type. */
@Composable
fun TitleArt(card: Card, maxHeight: Dp = 96.dp) {
    if (card.logo != null) {
        AsyncImage(
            model = card.logo,
            contentDescription = card.title,
            contentScale = ContentScale.Fit,
            alignment = Alignment.CenterStart,
            modifier = Modifier.height(maxHeight).width(maxHeight * 3.4f),
        )
    } else {
        Text(
            card.title.uppercase(),
            style = DisplayTitle,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.width(560.dp),
        )
    }
}

@Composable
fun MetaLine(items: List<String>) {
    Text(
        items.joinToString("  •  "),
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
    )
}

/** Rounded action button; icon-only when [label] is null. */
@Composable
fun PillButton(
    @DrawableRes icon: Int?,
    label: String?,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    active: Boolean = false,
) {
    Surface(
        onClick = onClick,
        modifier = modifier.height(44.dp),
        shape = ClickableSurfaceDefaults.shape(CircleShape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = if (active) Color(0x66FFFFFF) else FluxColors.Faint,
            contentColor = Color.White,
            focusedContainerColor = Color.White,
            focusedContentColor = Color.Black,
        ),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1.06f),
    ) {
        Row(
            Modifier.fillMaxHeight().padding(horizontal = if (label == null) 12.dp else 18.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (icon != null) Icon(painterResource(icon), label, Modifier.size(20.dp))
            if (label != null) Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
        }
    }
}

/** D-pad text field: select opens the system keyboard. */
@Composable
fun TvTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    password: Boolean = false,
    keyboardType: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Done,
    onSubmit: () -> Unit = {},
) {
    var focused by remember { mutableStateOf(false) }
    val state = rememberTextFieldState(value)
    val onChange by rememberUpdatedState(onValueChange)
    val emitted = remember { arrayOf(value) }
    LaunchedEffect(state) {
        snapshotFlow { state.text.toString() }.collect {
            emitted[0] = it
            onChange(it)
        }
    }
    // Mirror the caller's value back only when it rewrote what we sent (pairing-code
    // filtering); comparing against live text would clobber fast typing.
    LaunchedEffect(value) {
        if (value != emitted[0] && state.text.toString() != value) state.setTextAndPlaceCursorAtEnd(value)
    }

    val shape = RoundedCornerShape(12.dp)
    val fieldModifier = modifier
        .onFocusChanged { focused = it.isFocused }
        .height(52.dp)
        .clip(shape)
        .background(if (focused) Color(0x33FFFFFF) else FluxColors.Surface)
        .border(2.dp, if (focused) Color.White else Color.Transparent, shape)
    val decorator = TextFieldDecorator { inner ->
        Box(Modifier.fillMaxSize().padding(horizontal = 16.dp), contentAlignment = Alignment.CenterStart) {
            if (state.text.isEmpty()) Text(placeholder, color = FluxColors.Muted, style = MaterialTheme.typography.bodyLarge.copy(fontSize = 18.sp))
            inner()
        }
    }
    val style = TextStyle(color = Color.White, fontSize = 18.sp, fontFamily = Archivo)
    val options = KeyboardOptions(keyboardType = keyboardType, imeAction = imeAction, autoCorrectEnabled = false)
    if (password) {
        BasicSecureTextField(
            state = state,
            modifier = fieldModifier,
            textStyle = style,
            cursorBrush = SolidColor(Color.White),
            keyboardOptions = options.copy(keyboardType = KeyboardType.Password),
            onKeyboardAction = { onSubmit() },
            decorator = decorator,
        )
    } else {
        BasicTextField(
            state = state,
            modifier = fieldModifier,
            textStyle = style,
            cursorBrush = SolidColor(Color.White),
            keyboardOptions = options,
            onKeyboardAction = { onSubmit() },
            lineLimits = TextFieldLineLimits.SingleLine,
            decorator = decorator,
        )
    }
}

/** The web splash's sliding accent bar, used for every loading state. */
@Composable
fun Loading(modifier: Modifier = Modifier) {
    val transition = rememberInfiniteTransition(label = "loading")
    val x by transition.animateFloat(
        -0.4f, 1f, infiniteRepeatable(tween(1100, easing = CubicBezierEasing(0.65f, 0f, 0.35f, 1f)), RepeatMode.Restart),
        label = "slide",
    )
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Box(Modifier.width(120.dp).height(3.dp).clip(CircleShape).background(FluxColors.Line)) {
            Box(
                Modifier
                    .fillMaxHeight()
                    .width(48.dp)
                    .graphicsLayer { translationX = x * 120.dp.toPx() }
                    .clip(CircleShape)
                    .background(Color.White),
            )
        }
    }
}

/** App icon and wordmark, as on the web splash. */
@Composable
fun BrandMark(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(contentAlignment = Alignment.Center) {
            Box(
                Modifier.size(56.dp).background(
                    Brush.radialGradient(listOf(FluxColors.Mark.copy(alpha = 0.35f), Color.Transparent)),
                ),
            )
            Image(painterResource(R.mipmap.ic_launcher), null, Modifier.size(36.dp).clip(RoundedCornerShape(9.dp)))
        }
        Spacer(Modifier.width(8.dp))
        Text("Flux", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Black)
    }
}

/**
 * Fade-and-rise entrance. Skipped on low-RAM TVs, where every extra frame of
 * work competes with decoding.
 */
@Composable
fun Modifier.reveal(delayMillis: Int = 0): Modifier {
    if (Device.lowRam) return this
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        progress.animateTo(1f, tween(Motion.enter, delayMillis, Motion.EaseOut))
    }
    return graphicsLayer {
        alpha = progress.value
        translationY = (1f - progress.value) * 18.dp.toPx()
    }
}

@Composable
fun ErrorView(message: String, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    val focus = remember { FocusRequester() }
    Column(
        modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(message, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(bottom = 20.dp).width(520.dp))
        PillButton(null, "Retry", onRetry, Modifier.focusRequester(focus))
    }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
}

/** Keeps the focused card at the row's leading edge instead of the far end. */
@Composable
fun rememberStartPivot(leading: Dp): BringIntoViewSpec {
    val px = with(LocalDensity.current) { leading.toPx() }
    return remember(px) {
        object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = offset - px
        }
    }
}
