# State, Effects, And Navigation

Use this reference for screen ownership, lifecycle collection, coroutine effects, route arguments, restoration, deep links, tab history, and Android back.

## Contents

- [Screen contract](#screen-contract)
- [Restoration and route ownership](#restoration-and-route-ownership)
- [Effects and cancellation](#effects-and-cancellation)
- [Navigation and back](#navigation-and-back)

## Screen Contract

Every implemented screen has one immutable state value and one event boundary, even when the first fixture is static. The route collects state and connects host behavior; the screen renders values and emits events.

```kotlin
data class ItemUi(
    val id: String,
    val title: String,
)

data class ScreenState(
    val loading: Boolean = false,
    val items: List<ItemUi> = emptyList(),
    val errorMessage: String? = null,
)

sealed interface ScreenEvent {
    data object Retry : ScreenEvent
    data class ItemSelected(val id: String) : ScreenEvent
}

@Composable
fun ExampleRoute(viewModel: ExampleViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    ExampleScreen(state = state, onEvent = viewModel::onEvent)
}

@Composable
fun ExampleScreen(
    state: ScreenState,
    onEvent: (ScreenEvent) -> Unit,
) {
    when {
        state.loading -> LoadingContent()
        state.errorMessage != null -> ErrorContent(
            message = state.errorMessage,
            onRetry = { onEvent(ScreenEvent.Retry) },
        )
        else -> ItemList(
            items = state.items,
            onItemClick = { onEvent(ScreenEvent.ItemSelected(it)) },
        )
    }
}
```

Expose `StateFlow<ScreenState>` from the state holder and collect it with `collectAsStateWithLifecycle()`. Do not use raw `collectAsState()` for a screen flow or launch collection from a composable body. Keep one-time host commands such as navigation or a snackbar in an explicit event/effect channel; do not encode an event as sticky screen state unless it is genuinely renderable state.

## Restoration And Route Ownership

Make a written decision for each value:

| Value | Owner |
| --- | --- |
| Typed destination arguments and deep-link inputs | Navigation back-stack entry; decode and validate at the route/state-holder boundary. |
| Small user input or selected identifiers needed after process recreation | `SavedStateHandle` in a `ViewModel`, or `rememberSaveable` for truly local UI state. |
| Durable user or domain data | Repository/database, reloaded from an identifier; never place large models in saved state. |
| Scroll, focus, sheet visibility, and draft values | Choose explicitly based on expected restoration; do not duplicate them in two owners. |

When typed Navigation Compose routes are available, define serializable route types instead of concatenating path strings:

```kotlin
@Serializable
data class ItemDestination(val itemId: String)

interface ItemRepository {
    suspend fun loadItems(parentId: String): List<ItemUi>
}

class ExampleViewModel(
    private val savedStateHandle: SavedStateHandle,
    private val repository: ItemRepository,
) : ViewModel() {
    private val destination = savedStateHandle.toRoute<ItemDestination>()
    private val _state = MutableStateFlow(ScreenState())
    val state: StateFlow<ScreenState> = _state.asStateFlow()

    init {
        require(destination.itemId.isNotBlank())
        load()
    }

    fun onEvent(event: ScreenEvent) {
        when (event) {
            ScreenEvent.Retry -> load()
            is ScreenEvent.ItemSelected -> savedStateHandle["selectedItemId"] = event.id
        }
    }

    private fun load() {
        viewModelScope.launch {
            _state.update { it.copy(loading = true, errorMessage = null) }
            try {
                val items = repository.loadItems(destination.itemId)
                _state.value = ScreenState(items = items)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                _state.value = ScreenState(errorMessage = "Unable to load items")
            }
        }
    }
}
```

`CancellationException` is coroutine control flow: always rethrow it before mapping other failures to renderable error state. This keeps replacement loads and `ViewModel` teardown cancellable instead of briefly rendering a failure for work that was intentionally stopped.

Use the project's `ViewModel` factory or dependency-injection convention. Test process restoration for decisions stored in `SavedStateHandle`; test invalid or missing deep-link inputs rather than trusting external route data.

## Effects And Cancellation

- `LaunchedEffect(identity)` starts composition-owned suspend work. A key change cancels the previous coroutine before starting the replacement; leaving composition cancels it. Key it by the stable domain value whose change must restart work.
- `DisposableEffect(owner, identity)` owns listener registration, observer attachment, or callbacks that require matching `onDispose` cleanup.
- `rememberUpdatedState(callback)` lets a long-lived effect invoke the newest callback without restarting solely because a lambda instance changed.
- Put work that must survive composition in the state holder's structured scope. Never use `GlobalScope`, an unkeyed coroutine from the composable body, or a mutable object whose equality changes unpredictably as an effect key.

```kotlin
@Composable
fun ItemVisibilityEffect(
    itemId: String,
    lifecycleOwner: LifecycleOwner = LocalLifecycleOwner.current,
    onVisible: (String) -> Unit,
    onStopped: () -> Unit,
) {
    val currentOnVisible by rememberUpdatedState(onVisible)
    val currentOnStopped by rememberUpdatedState(onStopped)

    LaunchedEffect(itemId) {
        currentOnVisible(itemId)
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) currentOnStopped()
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
}
```

If an effect starts a child job, player request, animation, or callback API, prove what cancels it on key change and disposal. Wrap callback APIs with cancellation-aware adapters rather than leaving orphan work.

## Navigation And Back

Keep a single navigation boundary around leaf UI:

```kotlin
@Serializable
data object ItemsDestination

@Composable
fun AppNavHost(navController: NavHostController, modifier: Modifier = Modifier) {
    NavHost(
        navController = navController,
        startDestination = ItemsDestination,
        modifier = modifier,
    ) {
        composable<ItemsDestination> {
            ItemsRoute(
                onItemSelected = { itemId ->
                    navController.navigate(ItemDestination(itemId))
                },
            )
        }
        composable<ItemDestination>(
            deepLinks = listOf(
                navDeepLink<ItemDestination>(basePath = "https://example.com/items")
            ),
        ) {
            val viewModel: ExampleViewModel = viewModel()
            ExampleRoute(viewModel = viewModel)
        }
    }
}
```

- Pass `onBack`, `onOpenItem`, and other host callbacks into route/screen boundaries. Never pass `NavController` to leaf composables.
- Let `NavHost` handle ordinary system and predictive back. Do not add an iOS-style custom back gesture. Use `BackHandler` only when a visible transient layer must consume back first; use a progress-aware predictive handler only when the current dependencies support it and the UI genuinely renders back progress.
- For top-level tabs, navigate with `launchSingleTop`, `restoreState`, and `popUpTo(...){ saveState = true }` so each nested graph restores its history. Define whether reselecting a tab returns to its root; do not accidentally flatten every tab into one route stack.
- Map each external URI to one typed destination, validate arguments, and define fallback behavior for unavailable content. Test cold-start deep links, in-app deep links, toolbar up, system back, predictive back, and back after process recreation when those paths are in scope.
