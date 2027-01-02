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
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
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

private val CardShape = RoundedCornerShape(12.dp)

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
            contentColor = FluxColors.Ink,
            focusedContainerColor = FluxColors.Surface,
            focusedContentColor = FluxColors.Ink,
            pressedContainerColor = FluxColors.Surface,
            pressedContentColor = FluxColors.Ink,
        ),
        border = ClickableSurfaceDefaults.border(
            focusedBorder = Border(BorderStroke(3.dp, FluxColors.Ink), shape = CardShape),
        ),
        // Focus lifts the card; a click presses it in, like mobile's 0.97 tap.
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1.05f, pressedScale = 0.97f),
    ) {
        Column(Modifier.padding(5.dp)) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .aspectRatio(if (wide) 16f / 9f else 2f / 3f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(FluxColors.Placeholder),
            ) {
                ShimmerImage(
                    model = if (wide) card.wide ?: card.backdrop else card.poster,
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                    fallback = { NoArtwork(card, wide) },
                )
                card.progress?.let { ProgressLine(it, Modifier.align(Alignment.BottomStart)) }
                SourceBadge(card, Modifier.align(Alignment.TopStart).padding(5.dp))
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
    Box(modifier.fillMaxWidth().height(4.dp).background(Color(0x66000000))) {
        Box(Modifier.fillMaxWidth(fraction.coerceIn(0.02f, 1f)).fillMaxHeight().background(FluxColors.Ink))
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
            Icon(painterResource(res), null, Modifier.size(18.dp), tint = FluxColors.Ink)
            Spacer(Modifier.width(8.dp))
        }
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, letterSpacing = (-0.3).sp)
    }
}

/**
 * Full-screen artwork with the left and bottom scrims used on Home and Detail.
 * The window already paints the background, and each scrim covers only the
 * area it darkens: weak TV GPUs pay for every full-screen layer on each frame.
 */
@Composable
fun Backdrop(url: String?) {
    Box(Modifier.fillMaxSize()) {
        if (Device.lowRam) {
            ShimmerImage(url, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        } else {
            Crossfade(url, animationSpec = tween(Motion.enter * 2, easing = Motion.EaseOut), label = "backdrop") { current ->
                ShimmerImage(current, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            }
        }
        Box(
            Modifier.fillMaxHeight().fillMaxWidth(0.8f).background(
                Brush.horizontalGradient(0f to FluxColors.scrim(0.95f), 0.5625f to FluxColors.scrim(0.6f), 1f to Color.Transparent),
            ),
        )
        Box(
            Modifier.fillMaxWidth().fillMaxHeight(0.65f).align(Alignment.BottomStart).background(
                Brush.verticalGradient(0f to Color.Transparent, 0.615f to FluxColors.scrim(0.8f), 1f to FluxColors.Background),
            ),
        )
    }
}

/** Logo artwork when available, else the title in large type. */
@Composable
fun TitleArt(card: Card, maxHeight: Dp = 96.dp) {
    if (card.logo != null) {
        ShimmerImage(
            model = card.logo,
            contentDescription = card.title,
            contentScale = ContentScale.Fit,
            alignment = Alignment.CenterStart,
            shimmer = false,
            modifier = Modifier.height(maxHeight).width(maxHeight * 3.4f),
        )
    } else {
        Text(
            card.title,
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
    contentDescription: String? = null,
) {
    Surface(
        onClick = onClick,
        modifier = modifier.height(52.dp).then(if (label == null) Modifier.width(52.dp) else Modifier),
        shape = ClickableSurfaceDefaults.shape(CircleShape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = if (active) FluxColors.Selected else FluxColors.Faint,
            contentColor = FluxColors.Ink,
            focusedContainerColor = FluxColors.Ink,
            focusedContentColor = FluxColors.Background,
            pressedContainerColor = FluxColors.Ink,
            pressedContentColor = FluxColors.Background,
        ),
        // Same pill as mobile: 52dp, solid fill, no outline. Focus lifts it,
        // a click presses it in.
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1.06f, pressedScale = 0.94f),
    ) {
        Row(
            Modifier.fillMaxHeight().padding(horizontal = if (label == null) 0.dp else 22.dp)
                .then(if (label == null) Modifier.fillMaxWidth() else Modifier),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        ) {
            if (icon != null) Icon(painterResource(icon), contentDescription ?: label, Modifier.size(22.dp))
            if (label != null) Text(label, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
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
    val keyboard = LocalSoftwareKeyboardController.current
    // A custom keyboard action replaces Compose's default, so hide the keyboard here.
    val submit = { keyboard?.hide(); onSubmit() }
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
        .background(if (focused) FluxColors.Elevated else FluxColors.Surface)
        .border(2.dp, if (focused) FluxColors.Ink else Color.Transparent, shape)
    val decorator = TextFieldDecorator { inner ->
        Box(Modifier.fillMaxSize().padding(horizontal = 16.dp), contentAlignment = Alignment.CenterStart) {
            if (state.text.isEmpty()) Text(placeholder, color = FluxColors.Muted, style = MaterialTheme.typography.bodyLarge.copy(fontSize = 18.sp))
            inner()
        }
    }
    val style = TextStyle(color = FluxColors.Ink, fontSize = 18.sp, fontFamily = SchibstedGrotesk)
    val options = KeyboardOptions(keyboardType = keyboardType, imeAction = imeAction, autoCorrectEnabled = false)
    if (password) {
        BasicSecureTextField(
            state = state,
            modifier = fieldModifier,
            textStyle = style,
            cursorBrush = SolidColor(FluxColors.Ink),
            keyboardOptions = options.copy(keyboardType = KeyboardType.Password),
            onKeyboardAction = { submit() },
            decorator = decorator,
        )
    } else {
        BasicTextField(
            state = state,
            modifier = fieldModifier,
            textStyle = style,
            cursorBrush = SolidColor(FluxColors.Ink),
            keyboardOptions = options,
            onKeyboardAction = { submit() },
            lineLimits = TextFieldLineLimits.SingleLine,
            decorator = decorator,
        )
    }
}

/** The splash's sliding brand-blue bar (web, macOS), used for every loading state. */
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
                    .background(FluxColors.Mark),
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
        Text("Flux", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp)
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
fun ErrorView(message: String, onRetry: () -> Unit, modifier: Modifier = Modifier, retryLabel: String = "Retry") {
    val focus = remember { FocusRequester() }
    Column(
        modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(message, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(bottom = 20.dp).width(520.dp))
        PillButton(null, retryLabel, onRetry, Modifier.focusRequester(focus))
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

/** Where a card plays from when sources are mixed: "Online", a server, or "2 servers". */
@Composable
private fun SourceBadge(card: Card, modifier: Modifier) {
    val servers = 1 + card.alternates.count { it.ref is app.flux.tv.model.Ref.Server }
    val label = when {
        card.ref is app.flux.tv.model.Ref.Server && servers > 1 -> "$servers servers"
        else -> card.source
    } ?: return
    Text(
        label,
        style = MaterialTheme.typography.labelSmall,
        color = Color.White,
        maxLines = 1,
        modifier = modifier.background(Color(0xB3000000), RoundedCornerShape(4.dp)).padding(horizontal = 5.dp, vertical = 1.dp),
    )
}

/**
 * Stand-in for titles without artwork: a quiet gradient tile with a film icon
 * and the full title, so it reads as "no picture" rather than a broken image.
 */
@Composable
private fun NoArtwork(card: Card, wide: Boolean) {
    Column(
        Modifier
            .fillMaxSize()
            .background(Brush.linearGradient(listOf(Color(0xFF2A2A2E), Color(0xFF151517))))
            .border(1.dp, Color(0x1FFFFFFF), RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = if (wide) 8.dp else 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(
            painterResource(R.drawable.ic_play_circle),
            contentDescription = null,
            tint = Color(0x59FFFFFF),
            modifier = Modifier.size(if (wide) 28.dp else 32.dp),
        )
        Spacer(Modifier.height(if (wide) 6.dp else 10.dp))
        Text(
            card.title,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = Color(0xE6FFFFFF),
            textAlign = TextAlign.Center,
            maxLines = if (wide) 2 else 4,
            overflow = TextOverflow.Ellipsis,
        )
        card.year?.takeIf { !wide }?.let {
            Spacer(Modifier.height(4.dp))
            Text(it.toString(), style = MaterialTheme.typography.labelSmall, color = FluxColors.Muted)
        }
    }
}
