package app.flux.tv.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.type
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import app.flux.tv.R

internal data class TrackOption(val label: String, val group: Tracks.Group?, val index: Int, val selected: Boolean)

internal fun audioOptions(tracks: Tracks): List<TrackOption> =
    tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }.flatMap { group ->
        (0 until group.length).filter(group::isTrackSupported).map { i ->
            val format = group.getTrackFormat(i)
            val channels = when (format.channelCount) {
                1 -> "Mono"; 2 -> "Stereo"; 6 -> "5.1"; 8 -> "7.1"
                else -> if (format.channelCount > 0) "${format.channelCount}ch" else null
            }
            val label = listOfNotNull(
                format.label ?: format.language?.let { java.util.Locale.forLanguageTag(it).displayLanguage }?.ifEmpty { null },
                channels,
            ).joinToString(" · ").ifEmpty { "Track ${i + 1}" }
            TrackOption(label, group, i, group.isTrackSelected(i))
        }
    }

internal fun subtitleOptions(tracks: Tracks, player: Player): List<TrackOption> {
    val text = tracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }.flatMap { group ->
        (0 until group.length).mapNotNull { i ->
            val format = group.getTrackFormat(i)
            if (!group.isTrackSupported(i)) return@mapNotNull null
            TrackOption(
                format.label
                    ?: format.language?.let { java.util.Locale.forLanguageTag(it).displayLanguage }?.ifEmpty { null }
                    ?: "Subtitles",
                group,
                i,
                group.isTrackSelected(i),
            )
        }
    }
    val off = C.TRACK_TYPE_TEXT in player.trackSelectionParameters.disabledTrackTypes || text.none { it.selected }
    return listOf(TrackOption("Off", null, 0, off)) + text
}

@Composable
internal fun TrackPanel(title: String, options: List<TrackOption>, focus: FocusRequester, onSelect: (TrackOption) -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.CenterEnd) {
        Column(
            Modifier.fillMaxHeight().width(300.dp).background(Color(0xF2141414)).padding(20.dp),
        ) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(12.dp))
            val initial = options.indexOfFirst { it.selected }.coerceAtLeast(0)
            val list = rememberLazyListState()
            LaunchedEffect(title, initial, options.size) {
                if (options.isNotEmpty()) {
                    list.scrollToItem(initial)
                    androidx.compose.runtime.withFrameNanos { }
                    focus.requestFocus()
                }
            }
            LazyColumn(
                modifier = Modifier.focusGroup(),
                state = list,
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items(options.size) { i ->
                    val option = options[i]
                    Surface(
                        onClick = { onSelect(option) },
                        modifier = Modifier.fillMaxWidth().then(if (i == initial) Modifier.focusRequester(focus) else Modifier),
                        shape = ClickableSurfaceDefaults.shape(RoundedCornerShape(8.dp)),
                        colors = ClickableSurfaceDefaults.colors(
                            containerColor = Color.Transparent,
                            contentColor = Color.White,
                            focusedContainerColor = Color.White,
                            focusedContentColor = Color.Black,
                        ),
                        scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
                    ) {
                        Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(22.dp)) {
                                if (option.selected) Icon(painterResource(R.drawable.ic_check), null, Modifier.size(20.dp))
                            }
                            Spacer(Modifier.width(8.dp))
                            Text(option.label, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
        }
    }
}
