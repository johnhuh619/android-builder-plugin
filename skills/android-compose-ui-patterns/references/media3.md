# Optional Media3 Playback

Read this reference only when the selected source slice contains prerecorded local or remote audio/video playback. Follow the existing project's Media3 version and dependency conventions.

## Contents

- [Ownership](#ownership)
- [Queue and active page](#queue-and-active-page)
- [Lifecycle and reuse](#lifecycle-and-reuse)
- [Deterministic states](#deterministic-states)

## Ownership

Media3 players belong to a controller/state holder, never a lazy item or leaf composable. Expose renderable state separately from the player so previews and tests do not need a decoder, network, or device.

```kotlin
enum class PlaybackPhase { Idle, Buffering, Ready, Ended, Error }

data class MediaUiState(
    val phase: PlaybackPhase = PlaybackPhase.Idle,
    val muted: Boolean = false,
    val errorMessage: String? = null,
)

data class PlayableItem(
    val id: String,
    val uri: Uri,
)

class Media3Controller(context: Context) : Closeable {
    val player: ExoPlayer = ExoPlayer.Builder(context.applicationContext).build()
    private val _state = MutableStateFlow(MediaUiState())
    val state: StateFlow<MediaUiState> = _state.asStateFlow()

    init {
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                val phase = when (playbackState) {
                    Player.STATE_BUFFERING -> PlaybackPhase.Buffering
                    Player.STATE_READY -> PlaybackPhase.Ready
                    Player.STATE_ENDED -> PlaybackPhase.Ended
                    else -> PlaybackPhase.Idle
                }
                _state.update { it.copy(phase = phase, errorMessage = null) }
            }

            override fun onPlayerError(error: PlaybackException) {
                _state.update {
                    it.copy(phase = PlaybackPhase.Error, errorMessage = "Playback failed")
                }
            }
        })
    }

    fun setMuted(muted: Boolean) {
        player.volume = if (muted) 0f else 1f
        _state.update { it.copy(muted = muted) }
    }

    override fun close() {
        player.release()
    }
}
```

Map application resources, files, and content URIs to local `MediaItem`s; map approved HTTPS URIs to remote `MediaItem`s. Keep network policy, caching, authentication, and retry behavior in existing data/platform adapters rather than composables.

## Queue And Active Page

Replace a queue atomically so stale items do not continue playing:

```kotlin
fun Media3Controller.replaceQueue(items: List<PlayableItem>, startIndex: Int = 0) {
    val mediaItems = items.map { MediaItem.fromUri(it.uri) }
    player.setMediaItems(mediaItems, startIndex, C.TIME_UNSET)
    player.prepare()
}

fun Media3Controller.setActive(active: Boolean) {
    player.playWhenReady = active
    if (!active) player.pause()
}
```

Validate `startIndex` for an empty or replaced queue. Preserve position only when the same stable domain item remains selected; otherwise seek to the intended initial position. A queued replacement cancels the old playback intent and publishes buffering/error state for the new queue.

Only the active pager item plays. The screen state holder receives the settled page's stable ID, binds that item to the shared controller, and pauses the previous item before starting the next. Never allocate one player per composed page; pagers retain off-screen pages.

## Lifecycle And Reuse

- Give one route, feature, or application-scoped state holder explicit controller ownership. Reuse its player across recomposition and page changes.
- Pause on the selected lifecycle boundary, normally `ON_STOP`, and remember whether playback should resume. Register with `DisposableEffect(lifecycleOwner, controller)` and remove the observer in `onDispose`.
- Release exactly once when the owning `ViewModel` is cleared or the retained feature owner closes. A leaf leaving composition pauses/unbinds; it does not release a shared player.
- Render `PlayerView` or a Compose media surface as a view adapter. The controller owns media commands, buffering, mute, error, and queue policy.
- Test background/foreground, route replacement, rapid page changes, queue replacement, mute, buffering, end, failure, and owner destruction.

## Deterministic States

Provide fixtures for idle, buffering, ready/paused, ready/playing, muted, ended, and error. Previews render controls and placeholders from `MediaUiState`; they never start the real player. Unit tests use a small playback interface or fake controller, while runtime verification uses a deterministic local asset before exercising approved remote media.

This reference is limited to prerecorded playback. Real-time communication and media capture are outside its scope.
