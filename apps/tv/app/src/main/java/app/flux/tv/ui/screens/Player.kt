package app.flux.tv.ui.screens

import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.CueGroup
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import com.margelo.nitro.app.fluxvideo.SubtitleRenderers
import com.margelo.nitro.app.fluxvideo.SubtitleSelector
import com.margelo.nitro.app.fluxvideo.playbackEngine
import androidx.tv.material3.Text
import app.flux.tv.Flux
import app.flux.tv.core.Device
import app.flux.tv.core.Http
import app.flux.tv.core.ServerSession
import app.flux.tv.server.PlayInfo
import app.flux.tv.server.Playback
import app.flux.tv.server.Segment
import app.flux.tv.ui.SchibstedGrotesk
import app.flux.tv.ui.ErrorView
import app.flux.tv.ui.Loading
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

@Composable
fun PlayerScreen(serverId: String, fileId: Int, onClose: () -> Unit, onPlay: (Int) -> Unit) {
    BackHandler(onBack = onClose)
    val session = Flux.server(serverId)
    if (session == null) {
        ErrorView("This server is no longer connected.", onClose, retryLabel = "Go back")
        return
    }
    var attempt by remember { mutableIntStateOf(0) }
    val result by produceState<Result<PlayInfo>?>(null, fileId, attempt) {
        value = try {
            Result.success(Playback.load(session, fileId))
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Result.failure(failure)
        }
    }
    val info = result
    when {
        info == null -> Loading()
        info.isFailure -> ErrorView(info.exceptionOrNull()?.message ?: "Could not start playback.", { attempt++ }, retryLabel = "Retry playback")
        else -> VideoPlayer(session, info.getOrThrow(), onClose, onPlay)
    }
}

private enum class Panel { AUDIO, SUBTITLES, SECONDARY }

@OptIn(UnstableApi::class)
@Composable
internal fun VideoPlayer(
    session: ServerSession?, info: PlayInfo, onClose: () -> Unit, onPlay: (Int) -> Unit,
    client: okhttp3.OkHttpClient = Http.client,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val selector = remember(info.fileId) { SubtitleSelector(context) }
    val renderers = remember(info.fileId) { SubtitleRenderers(context) }
    val player = remember(info.fileId) {
        val subtitles = info.subtitles.map { track ->
            MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(track.url))
                .setId(track.id)
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage(track.language)
                .setLabel(track.label)
                .setSelectionFlags(if (track.isDefault) C.SELECTION_FLAG_DEFAULT else 0)
                .build()
        }
        playbackEngine(context, OkHttpDataSource.Factory(client), selector, renderers, Device.lowRam)
            .setSeekBackIncrementMs(10_000)
            .setSeekForwardIncrementMs(10_000)
            .setHandleAudioBecomingNoisy(true)
            .build()
            .apply {
                // The last audio and subtitle language picked here carries over to every title.
                val prefs = Flux.prefs
                trackSelectionParameters = trackSelectionParameters.buildUpon().apply {
                    prefs.audioLanguage?.let { setPreferredAudioLanguage(it) }
                    when (val text = prefs.subtitleLanguage) {
                        null -> Unit
                        "" -> setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                        else -> setPreferredTextLanguage(text)
                    }
                }.build()
                setMediaItem(
                    MediaItem.Builder().setUri(info.streamUrl).setSubtitleConfigurations(subtitles).build(),
                    (info.resumeSeconds * 1000).toLong(),
                )
                prepare()
                playWhenReady = true
            }
    }

    var playing by remember { mutableStateOf(true) }
    var buffering by remember { mutableStateOf(true) }
    var position by remember { mutableLongStateOf((info.resumeSeconds * 1000).toLong()) }
    var duration by remember { mutableLongStateOf(((info.duration ?: 0.0) * 1000).toLong()) }
    var videoAspect by remember { mutableFloatStateOf(16f / 9f) }
    var zoom by remember { mutableStateOf(false) }
    var cues by remember { mutableStateOf("") }
    var tracks by remember { mutableStateOf(Tracks.EMPTY) }
    var error by remember { mutableStateOf<String?>(null) }
    var stopped by remember { mutableStateOf(false) }
    var controls by remember { mutableStateOf(true) }
    var panel by remember { mutableStateOf<Panel?>(null) }
    var lastInput by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var reportedPlayed by remember { mutableStateOf(false) }
    val seekFocus = remember { FocusRequester() }
    val panelFocus = remember { FocusRequester() }
    val rootFocus = remember { FocusRequester() }
    var dismissedKinds by remember(info.fileId) { mutableStateOf(emptySet<String>()) }
    var autoSkipKind by remember(info.fileId) { mutableStateOf<String?>(null) }
    var autoSkipRemainingMs by remember(info.fileId) { mutableLongStateOf(AUTO_SKIP_COUNTDOWN_MS) }
    var enteredSegment by remember(info.fileId) { mutableStateOf<Pair<String, Double>?>(null) }

    // Keep the final pause behind any in-flight heartbeat, even when closing the player.
    val reportLock = remember(player) { Mutex() }
    val savedPause = remember(player) { java.util.concurrent.atomic.AtomicReference<Double?>(null) }
    val lifecycleOwner = androidx.lifecycle.compose.LocalLifecycleOwner.current
    fun report(paused: Boolean) {
        if (session == null) return
        val itemId = info.itemId ?: return
        val pos = player.currentPosition / 1000.0
        val dur = player.duration.takeIf { it > 0 }?.div(1000.0)
        val played = dur != null && pos >= dur * 0.95
        if (played) reportedPlayed = true
        scope.launch(Dispatchers.IO) {
            reportLock.withLock {
                try {
                    val stop = Playback.report(session, itemId, pos, dur, paused, played)
                    savedPause.set(if (paused) pos else null)
                    if (stop) withContext(Dispatchers.Main) { player.pause(); stopped = true }
                } catch (cancelled: kotlinx.coroutines.CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                }
            }
        }
    }

    DisposableEffect(player, lifecycleOwner) {
        val lifecycleObserver = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE ||
                event == androidx.lifecycle.Lifecycle.Event.ON_STOP
            ) {
                if (player.isPlaying || player.playWhenReady) {
                    player.pause()
                    report(paused = true)
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(lifecycleObserver)
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                playing = isPlaying
                if (!isPlaying && player.playbackState == Player.STATE_READY) report(paused = true)
            }

            override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK) {
                    enteredSegment = null
                    position = newPosition.positionMs
                }
                if (Flux.prefs.handoff && reason == Player.DISCONTINUITY_REASON_SEEK && !player.playWhenReady) {
                    report(paused = true)
                }
            }

            override fun onPlaybackStateChanged(state: Int) {
                buffering = state == Player.STATE_BUFFERING
                if (player.duration > 0) duration = player.duration
                if (state == Player.STATE_ENDED) {
                    report(paused = true)
                    val next = info.nextFileId?.takeIf { SleepTimer.mode != SleepTimer.Mode.END_OF_EPISODE }
                    if (SleepTimer.mode == SleepTimer.Mode.END_OF_EPISODE) SleepTimer.set(SleepTimer.Mode.OFF)
                    next?.let(onPlay) ?: onClose()
                }
            }

            override fun onVideoSizeChanged(size: VideoSize) {
                if (size.width > 0 && size.height > 0) videoAspect = size.width * size.pixelWidthHeightRatio / size.height
            }

            override fun onEvents(player: Player, events: Player.Events) {
                if (events.containsAny(Player.EVENT_CUES, Player.EVENT_TRACKS_CHANGED)) {
                    renderers.syncMirror(player, selector)
                }
            }

            override fun onCues(group: CueGroup) {
                cues = group.cues.joinToString("\n") { it.text?.toString().orEmpty() }.trim()
            }

            override fun onTracksChanged(value: Tracks) {
                tracks = value
            }

            override fun onPlayerError(failure: PlaybackException) {
                error = failure.localizedMessage ?: "This TV could not play this file."
            }
        }
        player.addListener(listener)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(lifecycleObserver)
            player.removeListener(listener)
            val itemId = info.itemId
            val pos = player.currentPosition / 1000.0
            val dur = player.duration.takeIf { it > 0 }?.div(1000.0)
            player.release()
            if (session != null && itemId != null) {
                CoroutineScope(Dispatchers.IO + NonCancellable).launch {
                    reportLock.withLock {
                        if (!Flux.prefs.handoff || savedPause.get() != pos) {
                            runCatching { Playback.report(session, itemId, pos, dur, true, dur != null && pos >= dur * 0.95) }
                        }
                    }
                }
            }
        }
    }

    // Clock for the seek bar and progress heartbeat.
    LaunchedEffect(player) {
        val heartbeat = if (Flux.prefs.handoff) 3_000 else 10_000
        var tick = 0
        while (true) {
            delay(if (controls) 500 else 1_000)
            position = player.currentPosition
            if (player.duration > 0) duration = player.duration
            tick += if (controls) 500 else 1_000
            if (tick >= heartbeat && player.isPlaying) {
                tick = 0
                report(paused = false)
            }
            if (controls && panel == null && player.isPlaying && System.currentTimeMillis() - lastInput > 5_000) controls = false
            if (SleepTimer.expired() && player.isPlaying) {
                SleepTimer.set(SleepTimer.Mode.OFF)
                player.pause()
                controls = true
            }
        }
    }

    // With controls hidden the root holds focus so D-pad keys still reach the player.
    LaunchedEffect(controls, panel) {
        if (panel == null) runCatching { (if (controls) seekFocus else rootFocus).requestFocus() }
    }

    BackHandler {
        when {
            panel != null -> panel = null
            controls && player.isPlaying -> controls = false
            else -> onClose()
        }
    }

    val segment = info.segments.firstOrNull {
        it.kind !in dismissedKinds && position / 1000.0 >= it.start && position / 1000.0 < it.end - 1
    }

    fun skipSegment(target: Segment) {
        dismissedKinds = dismissedKinds + target.kind
        autoSkipKind = null
        enteredSegment = null
        player.seekTo((target.end * 1000).toLong())
        position = player.currentPosition
        scope.launch(Dispatchers.IO) {
            if (session != null) Playback.reportSkipBehavior(session, info.fileId, target.kind, "skip")
        }
    }

    fun watchSegment(target: Segment) {
        dismissedKinds = dismissedKinds + target.kind
        autoSkipKind = null
        enteredSegment = null
        scope.launch(Dispatchers.IO) {
            if (session != null) Playback.reportSkipBehavior(session, info.fileId, target.kind, "watch")
        }
    }

    LaunchedEffect(segment?.kind, position, playing, panel) {
        val posSec = position / 1000.0
        val current = segment
        if (current != null) {
            if (enteredSegment?.first != current.kind && playing) {
                enteredSegment = current.kind to posSec
            }
        } else {
            val entered = enteredSegment
            if (entered != null) {
                enteredSegment = null
                val def = info.segments.firstOrNull { it.kind == entered.first }
                if (def != null && !def.autoSkip && def.kind !in dismissedKinds && posSec - entered.second >= 3.0) {
                    scope.launch(Dispatchers.IO) {
                        if (session != null) Playback.reportSkipBehavior(session, info.fileId, def.kind, "watch")
                    }
                }
            }
        }
        if (current != null && current.autoSkip && panel == null) {
            if (autoSkipKind != current.kind) {
                autoSkipKind = current.kind
                autoSkipRemainingMs = AUTO_SKIP_COUNTDOWN_MS
            }
        } else {
            autoSkipKind = null
        }
    }

    LaunchedEffect(autoSkipKind, playing, panel) {
        val kind = autoSkipKind ?: return@LaunchedEffect
        var last = System.currentTimeMillis()
        while (autoSkipKind == kind) {
            delay(50)
            val now = System.currentTimeMillis()
            val delta = now - last
            last = now
            if (!playing || panel != null) continue
            val next = autoSkipRemainingMs - delta
            if (next <= 0L) {
                info.segments.firstOrNull { it.kind == kind }?.let(::skipSegment)
                break
            }
            autoSkipRemainingMs = next
        }
    }

    fun seekBy(ms: Long) {
        player.seekTo((player.currentPosition + ms).coerceIn(0, player.duration.coerceAtLeast(0)))
        position = player.currentPosition
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                lastInput = System.currentTimeMillis()
                when (event.key) {
                    Key.MediaPlayPause -> { if (player.isPlaying) player.pause() else player.play(); controls = true; true }
                    Key.MediaPlay -> { player.play(); true }
                    Key.MediaPause -> { player.pause(); controls = true; true }
                    Key.MediaFastForward -> { seekBy(30_000); controls = true; true }
                    Key.MediaRewind -> { seekBy(-10_000); controls = true; true }
                    Key.MediaNext -> { info.nextFileId?.let(onPlay); true }
                    Key.MediaPrevious -> { info.previousFileId?.let(onPlay); true }
                    else -> if (!controls && panel == null) {
                        if (segment != null && event.key in SkipKeys) {
                            skipSegment(segment)
                            return@onPreviewKeyEvent true
                        }
                        if (segment != null && segment.autoSkip && event.key == Key.DirectionLeft) {
                            watchSegment(segment)
                            return@onPreviewKeyEvent true
                        }
                        when (event.key) {
                            Key.DirectionLeft -> seekBy(-10_000)
                            Key.DirectionRight -> seekBy(10_000)
                            Key.DirectionCenter, Key.Enter, Key.NumPadEnter -> if (player.isPlaying) player.pause() else player.play()
                            Key.Back -> return@onPreviewKeyEvent false
                            else -> Unit
                        }
                        controls = true
                        true
                    } else false
                }
            }
            .focusRequester(rootFocus)
            .focusable(),
    ) {
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val screenAspect = maxWidth / maxHeight
            val fitWidth = if (videoAspect > screenAspect) maxWidth else maxHeight * videoAspect
            val coverWidth = if (videoAspect > screenAspect) maxHeight * videoAspect else maxWidth
            val width = if (zoom) coverWidth else fitWidth
            AndroidView(
                factory = { SurfaceView(it).apply { keepScreenOn = true; player.setVideoSurfaceView(this) } },
                onRelease = { player.clearVideoSurfaceView(it) },
                modifier = Modifier.requiredSize(width, width / videoAspect),
            )
        }

        AndroidView(factory = { renderers.secondary }, modifier = Modifier.fillMaxSize())
        if (cues.isNotEmpty()) {
            Text(
                cues,
                style = TextStyle(
                    color = Color.White,
                    fontFamily = SchibstedGrotesk,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Medium,
                    textAlign = TextAlign.Center,
                    shadow = Shadow(Color.Black, blurRadius = 6f),
                ),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(start = 60.dp, end = 60.dp, bottom = if (controls) 130.dp else 36.dp)
                    .background(Color(0x66000000), RoundedCornerShape(4.dp))
                    .padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }

        if (buffering && error == null) Loading()

        if (segment != null && !controls && panel == null) {
            if (segment.autoSkip && autoSkipKind == segment.kind) {
                val secs = ((autoSkipRemainingMs + 999L) / 1000L).coerceAtLeast(1L)
                val fraction = (1f - autoSkipRemainingMs.toFloat() / AUTO_SKIP_COUNTDOWN_MS.toFloat()).coerceIn(0f, 1f)
                Row(
                    modifier = Modifier.align(Alignment.BottomEnd).padding(end = 40.dp, bottom = 40.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "Watch ${segment.kind} (←)",
                        style = TextStyle(color = Color.White, fontFamily = SchibstedGrotesk, fontSize = 17.sp, fontWeight = FontWeight.SemiBold),
                        modifier = Modifier
                            .background(Color(0xCC27272A), RoundedCornerShape(50))
                            .padding(horizontal = 18.dp, vertical = 10.dp),
                    )
                    Box(
                        modifier = Modifier
                            .width(IntrinsicSize.Max)
                            .clip(CircleShape)
                            .background(Color.White)
                            .height(44.dp),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxHeight()
                                .fillMaxWidth(fraction)
                                .background(Color(0x24000000)),
                        )
                        Text(
                            "Skip ${segment.kind} · ${secs}s (OK)",
                            style = TextStyle(color = Color.Black, fontFamily = SchibstedGrotesk, fontSize = 17.sp, fontWeight = FontWeight.SemiBold),
                            modifier = Modifier.padding(horizontal = 18.dp),
                        )
                    }
                }
            } else {
                Text(
                    "Press OK to skip ${segment.kind}",
                    style = TextStyle(color = Color.Black, fontFamily = SchibstedGrotesk, fontSize = 18.sp, fontWeight = FontWeight.SemiBold),
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = 40.dp, bottom = 40.dp)
                        .background(Color.White, RoundedCornerShape(50))
                        .padding(horizontal = 18.dp, vertical = 10.dp),
                )
            }
        }

        if (error != null || stopped) {
            Box(Modifier.fillMaxSize().background(Color(0xCC000000))) {
                ErrorView(
                    if (stopped) "The server owner stopped this video." else error!!,
                    onRetry = {
                        error = null
                        stopped = false
                        player.prepare()
                        player.play()
                    },
                    retryLabel = "Retry playback",
                )
            }
        } else if (controls) {
            PlayerControls(
                info = info,
                playing = playing,
                position = position,
                duration = duration,
                seekFocus = seekFocus,
                onToggle = { if (player.isPlaying) player.pause() else player.play() },
                onSeek = ::seekBy,
                onPrevious = info.previousFileId?.let { { onPlay(it) } },
                onNext = info.nextFileId?.let { { onPlay(it) } },
                onAudio = { panel = Panel.AUDIO },
                onSubtitles = { panel = Panel.SUBTITLES },
                onZoom = { zoom = !zoom },
                sleep = SleepTimer.label(),
                onSleep = { SleepTimer.next(); lastInput = System.currentTimeMillis() },
                watchSegment = segment?.takeIf { it.autoSkip }?.let { w -> "Watch ${w.kind}" to { watchSegment(w) } },
                skip = segment?.let { w ->
                    val label = if (w.autoSkip && autoSkipKind == w.kind) {
                        val secs = ((autoSkipRemainingMs + 999L) / 1000L).coerceAtLeast(1L)
                        "Skip ${w.kind} · ${secs}s"
                    } else {
                        "Skip ${w.kind}"
                    }
                    label to { skipSegment(w) }
                },
                onBack = onClose,
            )
        }

        panel?.let { current ->
            val secondary = selector.secondary
            val options = when (current) {
                Panel.AUDIO -> audioOptions(tracks)
                Panel.SUBTITLES -> subtitleOptions(tracks, player) + TrackOption("Second subtitles…", null, -1, false)
                Panel.SECONDARY -> subtitleOptions(tracks, player).map {
                    it.copy(selected = if (it.group == null) secondary == null else
                        it.group.mediaTrackGroup == secondary?.group && it.index == secondary?.index)
                }
            }
            TrackPanel(
                title = when (current) { Panel.AUDIO -> "Audio"; Panel.SUBTITLES -> "Subtitles"; Panel.SECONDARY -> "Second subtitles" },
                options = options,
                focus = panelFocus,
                onSelect = select@ { option ->
                    if (option.index == -1) {
                        panel = Panel.SECONDARY
                        return@select
                    }
                    val group = option.group
                    val language = group?.getTrackFormat(option.index)?.language
                    val builder = player.trackSelectionParameters.buildUpon()
                    if (current == Panel.AUDIO) {
                        if (group != null) {
                            builder.setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, false)
                                .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, option.index))
                            language?.let { Flux.prefs.audioLanguage = it }
                        }
                    } else {
                        // Media3 overrides disable all other renderers of the same type.
                        // Let the dual selector assign the two subtitle streams independently.
                        selector.select(current == Panel.SECONDARY, group?.let {
                            SubtitleSelector.Track(it.mediaTrackGroup, option.index)
                        })
                        renderers.syncMirror(player, selector)
                        builder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                        if (current == Panel.SUBTITLES) {
                            Flux.prefs.subtitleLanguage = if (group == null) "" else language ?: Flux.prefs.subtitleLanguage
                        }
                    }
                    player.trackSelectionParameters = builder.build()
                    panel = null
                },
            )
        }
    }
}

private const val AUTO_SKIP_COUNTDOWN_MS = 4_000L
private val SkipKeys = setOf(Key.DirectionCenter, Key.Enter, Key.NumPadEnter)

/** Survives moving to the next episode, so "60 min" keeps counting across a binge. */
internal object SleepTimer {
    enum class Mode(val minutes: Int) { OFF(0), M15(15), M30(30), M60(60), M90(90), END_OF_EPISODE(0) }

    var mode by mutableStateOf(Mode.OFF)
        private set
    private var until = 0L

    fun set(value: Mode) {
        mode = value
        until = if (value.minutes > 0) System.currentTimeMillis() + value.minutes * 60_000L else 0L
    }

    fun next() = set(Mode.entries[(mode.ordinal + 1) % Mode.entries.size])

    fun expired() = until > 0 && System.currentTimeMillis() >= until

    fun label(): String = when (mode) {
        Mode.OFF -> "Sleep: off"
        Mode.END_OF_EPISODE -> "Sleep: end of episode"
        else -> "Sleep: ${((until - System.currentTimeMillis()) / 60_000 + 1).coerceAtLeast(1)} min"
    }
}
