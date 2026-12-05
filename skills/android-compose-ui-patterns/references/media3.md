# Optional Media3 Playback

Read this reference only when the selected source slice contains prerecorded local or remote audio/video playback. The scaffold does not add Media3; add it through the project's version catalog and follow an existing project's version and dependency conventions.

## Contents

- [Ownership](#ownership)
- [Queue and active page](#queue-and-active-page)
- [Lifecycle and reuse](#lifecycle-and-reuse)
- [Deterministic states](#deterministic-states)

## Ownership

Media3 players belong to a controller/state holder, never a lazy item or leaf composable. Expose renderable state separately from the player so previews and tests do not need a decoder, network, or device.

```kotlin
enum class PlaybackPhase { Idle, Buffering, Ready, Ended, Error }
enum class PlaybackIntent { Paused, Play }

data class MediaUiState(
    val phase: PlaybackPhase = PlaybackPhase.Idle,
    val isPlaying: Boolean = false,
    val playbackIntent: PlaybackIntent = PlaybackIntent.Paused,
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
    private var activePage = false
    private var lifecycleStarted = false

    init {
        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                val phase = when (playbackState) {
                    Player.STATE_BUFFERING -> PlaybackPhase.Buffering
                    Player.STATE_READY -> PlaybackPhase.Ready
                    Player.STATE_ENDED -> PlaybackPhase.Ended
                    else -> PlaybackPhase.Idle
                }
                _state.update { current ->
                    if (current.phase == PlaybackPhase.Error) current
                    else current.copy(phase = phase)
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                _state.update { it.copy(isPlaying = isPlaying) }
            }

            override fun onPlayerError(error: PlaybackException) {
                _state.update {
                    it.copy(
                        phase = PlaybackPhase.Error,
                        isPlaying = false,
                        errorMessage = "Playback failed",
                    )
                }
            }
        })
    }

    fun requestPlay() {
        _state.update { it.copy(playbackIntent = PlaybackIntent.Play) }
        applyPlaybackGate()
    }

    fun requestPause() {
        _state.update { it.copy(playbackIntent = PlaybackIntent.Paused) }
        applyPlaybackGate()
    }

    fun setActivePage(active: Boolean) {
        activePage = active
        applyPlaybackGate()
    }

    fun setLifecycleStarted(started: Boolean) {
        lifecycleStarted = started
        applyPlaybackGate()
    }

    private fun applyPlaybackGate() {
        val allowed = _state.value.playbackIntent == PlaybackIntent.Play &&
            activePage && lifecycleStarted
        if (allowed) player.play() else player.pause()
    }

    private fun resetPlaybackIntentForReplacement() {
        _state.update { it.copy(playbackIntent = PlaybackIntent.Paused) }
        applyPlaybackGate()
    }

    private fun beginNewLoad() {
        _state.update {
            it.copy(
                phase = PlaybackPhase.Buffering,
                isPlaying = false,
                errorMessage = null,
            )
        }
    }

    fun retry() {
        if (player.mediaItemCount == 0) return
        beginNewLoad()
        player.prepare()
        applyPlaybackGate()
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

A `Ready` phase plus `isPlaying` distinguishes ready/paused from ready/playing. `playbackIntent` records only the user's latest play or pause request; `activePage` and `lifecycleStarted` are independent permission gates around that intent. Changing the active-page or lifecycle gate never changes `playbackIntent`, so reopening either gate cannot resume content the user paused.

The player error callback is followed by an idle callback; keep `PlaybackPhase.Error` and its message through that sequence. Only `beginNewLoad()` clears the error for an explicit non-empty replacement or retry.

Map application resources, files, and content URIs to local `MediaItem`s; map approved HTTPS URIs to remote `MediaItem`s. Keep network policy, caching, authentication, and retry behavior in existing data/platform adapters rather than composables.

## Queue And Active Page

Add queue replacement inside `Media3Controller` so it can update player and renderable state as one policy decision:

```kotlin
fun replaceQueue(items: List<PlayableItem>, startIndex: Int = 0) {
    if (items.isEmpty()) {
        resetPlaybackIntentForReplacement()
        player.clearMediaItems()
        _state.update { current ->
            if (current.phase == PlaybackPhase.Error) current.copy(isPlaying = false)
            else current.copy(phase = PlaybackPhase.Idle, isPlaying = false)
        }
        return
    }

    require(startIndex in items.indices) { "startIndex must address the replacement queue" }
    val mediaItems = items.map { MediaItem.fromUri(it.uri) }
    resetPlaybackIntentForReplacement()
    beginNewLoad()
    player.setMediaItems(mediaItems, startIndex, C.TIME_UNSET)
    player.prepare()
}
```

An empty replacement calls `clearMediaItems()` and returns without calling indexed `setMediaItems`. For a non-empty replacement, reject an out-of-range `startIndex` before changing player or controller state. Every valid replacement resets `playbackIntent` to `Paused`, so playback of the new queue always requires a new user play request. This makes empty, invalid, and valid replacements deterministic.

Preserve position only when the same stable domain item remains selected; otherwise seek to the intended initial position. A non-empty replacement enters a new buffering state and clears a prior error through `beginNewLoad()`.

Only the active pager item may play. The screen state holder receives the settled page's stable ID, binds that item to the shared controller, and calls `setActivePage` without rewriting the user's intent. Never allocate one player per composed page; pagers retain off-screen pages.

## Lifecycle And Reuse

- Give one route, feature, or application-scoped state holder explicit controller ownership. Reuse its player across recomposition and page changes.
- Gate playback at the selected lifecycle boundary, normally with `setLifecycleStarted(false)` on `ON_STOP` and `setLifecycleStarted(true)` on `ON_START`. Do not call `requestPause()` for lifecycle or page changes because that would overwrite user intent. Register with `DisposableEffect(lifecycleOwner, controller)` and remove the observer in `onDispose`.
- Release exactly once when the owning `ViewModel` is cleared or the retained feature owner closes. A leaf leaving composition pauses/unbinds; it does not release a shared player.
- Render `PlayerView` or a Compose media surface as a view adapter. The controller owns media commands, buffering, mute, error, and queue policy.
- Test background/foreground, route replacement, rapid page changes, queue replacement, mute, buffering, end, failure, and owner destruction.

## Deterministic States

Provide fixtures for idle, buffering, ready/paused, ready/playing, muted, ended, and error. Previews render controls and placeholders from `MediaUiState`; they never start the real player. Unit tests use a small playback interface or fake controller, while runtime verification uses a deterministic local asset before exercising approved remote media.

This reference is limited to prerecorded playback. Real-time communication and media capture are outside its scope.
