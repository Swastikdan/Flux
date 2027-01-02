package app.flux.tv.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import app.flux.tv.R
import app.flux.tv.server.PlayInfo
import app.flux.tv.ui.FluxColors
import java.text.DateFormat
import java.util.Date

@Composable
internal fun PlayerControls(
    info: PlayInfo,
    playing: Boolean,
    position: Long,
    duration: Long,
    seekFocus: FocusRequester,
    onToggle: () -> Unit,
    onSeek: (Long) -> Unit,
    onPrevious: (() -> Unit)?,
    onNext: (() -> Unit)?,
    onAudio: () -> Unit,
    onSubtitles: () -> Unit,
    onZoom: () -> Unit,
    sleep: String,
    onSleep: () -> Unit,
    watchSegment: Pair<String, () -> Unit>? = null,
    skip: Pair<String, () -> Unit>?,
    onBack: () -> Unit,
) {
    val playFocus = remember { FocusRequester() }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().height(110.dp).background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent))))
        Box(
            Modifier.fillMaxWidth().height(170.dp).align(Alignment.BottomCenter)
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xE6000000)))),
        )
        Row(Modifier.padding(start = 20.dp, top = 18.dp), verticalAlignment = Alignment.CenterVertically) {
            ControlButton(R.drawable.ic_back, "Back", onBack)
            Spacer(Modifier.width(16.dp))
            Column {
                Text(info.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                info.subtitle?.let { Text(it, style = MaterialTheme.typography.bodyLarge, color = FluxColors.Muted) }
            }
        }
        Column(Modifier.align(Alignment.BottomCenter).padding(horizontal = 24.dp, vertical = 18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(formatTime(position), style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"))
                SeekBar(position, duration, info, onSeek, onToggle, Modifier.focusRequester(seekFocus).focusProperties { down = playFocus }.weight(1f).padding(horizontal = 14.dp))
                Text("-" + formatTime((duration - position).coerceAtLeast(0)), style = MaterialTheme.typography.titleSmall.copy(fontFeatureSettings = "tnum"))
            }
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                ControlButton(R.drawable.ic_skip_previous, "Previous", onPrevious ?: {}, enabled = onPrevious != null)
                ControlButton(R.drawable.ic_replay, "Back 10 seconds", { onSeek(-10_000) })
                ControlButton(
                    if (playing) R.drawable.ic_pause else R.drawable.ic_play,
                    if (playing) "Pause" else "Play",
                    onToggle,
                    Modifier.focusRequester(playFocus),
                    large = true,
                )
                ControlButton(R.drawable.ic_replay, "Forward 10 seconds", { onSeek(10_000) }, mirrored = true)
                ControlButton(R.drawable.ic_skip_next, "Next", onNext ?: {}, enabled = onNext != null)
                if (duration > 0) {
                    val ends = System.currentTimeMillis() + (duration - position)
                    Text(
                        "Ends at ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(ends))}",
                        style = MaterialTheme.typography.bodyLarge,
                        color = FluxColors.Muted,
                        modifier = Modifier.padding(start = 14.dp),
                    )
                }
                Spacer(Modifier.weight(1f))
                watchSegment?.let { (label, action) -> TextButton(label, action) }
                skip?.let { (label, action) -> TextButton(label, action) }
                TextButton(sleep, onSleep)
                ControlButton(R.drawable.ic_tune, "Audio", onAudio)
                ControlButton(R.drawable.ic_subtitles, "Subtitles", onSubtitles)
                ControlButton(R.drawable.ic_aspect, "Zoom", onZoom)
            }
        }
    }
}

@Composable
private fun ControlButton(
    icon: Int,
    description: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    large: Boolean = false,
    mirrored: Boolean = false,
) {
    Surface(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.size(if (large) 52.dp else 44.dp),
        shape = ClickableSurfaceDefaults.shape(CircleShape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = Color.Transparent,
            contentColor = Color.White,
            focusedContainerColor = Color.White,
            focusedContentColor = Color.Black,
            disabledContainerColor = Color.Transparent,
            disabledContentColor = Color(0x55FFFFFF),
        ),
    ) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Icon(
                painterResource(icon),
                description,
                Modifier.size(if (large) 30.dp else 24.dp).graphicsLayer(scaleX = if (mirrored) -1f else 1f),
            )
        }
    }
}

@Composable
private fun TextButton(label: String, onClick: () -> Unit) {
    Surface(
        onClick = onClick,
        modifier = Modifier.height(40.dp),
        shape = ClickableSurfaceDefaults.shape(CircleShape),
        colors = ClickableSurfaceDefaults.colors(
            containerColor = Color(0x33FFFFFF),
            contentColor = Color.White,
            focusedContainerColor = Color.White,
            focusedContentColor = Color.Black,
        ),
    ) {
        Box(Modifier.fillMaxHeight().padding(horizontal = 16.dp), contentAlignment = Alignment.Center) {
            Text(label, style = MaterialTheme.typography.titleSmall, maxLines = 1)
        }
    }
}

/** Focusable timeline; left/right seek 10 s, OK toggles playback. Chapter boundaries split the track like the design. */
@Composable
private fun SeekBar(position: Long, duration: Long, info: PlayInfo, onSeek: (Long) -> Unit, onToggle: () -> Unit, modifier: Modifier) {
    var focused by remember { mutableStateOf(false) }
    val fraction = if (duration > 0) (position.toFloat() / duration).coerceIn(0f, 1f) else 0f
    val total = duration / 1000.0
    val bounds = remember(info.chapters, total) {
        if (total <= 0) emptyList()
        else info.chapters.map { (it.start / total).toFloat() }.filter { it > 0.005f && it < 0.995f }
    }
    BoxWithConstraints(
        modifier
            .height(24.dp)
            .onFocusChanged { focused = it.isFocused }
            .onKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (event.key) {
                    Key.DirectionLeft -> { onSeek(-10_000); true }
                    Key.DirectionRight -> { onSeek(10_000); true }
                    Key.DirectionCenter, Key.Enter, Key.NumPadEnter -> { onToggle(); true }
                    else -> false
                }
            }
            .focusable(),
        contentAlignment = Alignment.CenterStart,
    ) {
        val height = if (focused) 6.dp else 4.dp
        Box(Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(3.dp)).background(Color(0x55FFFFFF)))
        Box(Modifier.fillMaxWidth(fraction).height(height).clip(RoundedCornerShape(3.dp)).background(Color.White))
        bounds.forEach { start ->
            Box(Modifier.offset(x = maxWidth * start).width(3.dp).height(height).background(Color.Black))
        }
        if (focused) {
            val thumb = 14.dp
            Box(
                Modifier
                    .offset(x = maxWidth * fraction - thumb / 2)
                    .size(thumb)
                    .clip(CircleShape)
                    .background(Color.White)
                    .border(2.dp, Color.Black, CircleShape),
            )
        }
    }
}

private fun formatTime(ms: Long): String {
    val total = (ms / 1000).coerceAtLeast(0)
    val h = total / 3600
    val m = (total % 3600) / 60
    val s = total % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}
