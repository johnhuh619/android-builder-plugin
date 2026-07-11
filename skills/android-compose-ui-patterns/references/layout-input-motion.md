# Layout, Input, Motion, And Accessibility

Use this reference for stable lazy identity, pagers, forms, focus, IME behavior, sheets, gestures, adaptation, reduced motion, semantics, and external automation.

## Contents

- [Lazy collections and pagers](#lazy-collections-and-pagers)
- [Forms, focus, IME, and sheets](#forms-focus-ime-and-sheets)
- [Motion and adaptation](#motion-and-adaptation)
- [Accessibility and automation](#accessibility-and-automation)

## Lazy Collections And Pagers

Lazy collections use stable domain keys. Indexes, display labels, and random IDs are not identity. Keep item state keyed to the same domain ID and provide `contentType` when multiple repeated layouts are expensive.

```kotlin
@Composable
fun ItemList(
    items: List<ItemUi>,
    onItemClick: (String) -> Unit,
) {
    LazyColumn {
        items(
            items = items,
            key = { item -> item.id },
            contentType = { "item" },
        ) { item ->
            ItemRow(item = item, onClick = { onItemClick(item.id) })
        }
    }
}
```

For a pager, key each page by domain identity and make the settled page an event owned by the screen state holder. Reordering must keep remembered page content attached to the same item.

```kotlin
@Composable
fun ItemPager(
    pages: List<ItemUi>,
    onPageSettled: (String) -> Unit,
) {
    val pagerState = rememberPagerState(pageCount = { pages.size })
    val currentPages by rememberUpdatedState(pages)
    val currentOnPageSettled by rememberUpdatedState(onPageSettled)

    LaunchedEffect(pagerState) {
        snapshotFlow { pagerState.settledPage }
            .distinctUntilChanged()
            .collect { index ->
                currentPages.getOrNull(index)?.id?.let(currentOnPageSettled)
            }
    }

    HorizontalPager(
        state = pagerState,
        key = { index -> pages[index].id },
    ) { index ->
        ItemPage(item = pages[index])
    }
}
```

Use the active domain ID, not merely a transient index, to control page-owned work. See [Media3](media3.md) when a page hosts playback.

## Forms, Focus, IME, And Sheets

Text input owns focus and IME actions at the screen boundary. Hoist values, validation, submission, and focus intent into `ScreenState`/`ScreenEvent`; leaf fields render the contract. Use a `FocusRequester` only for an explicit state transition, and key its `LaunchedEffect` by that transition rather than requesting focus on every recomposition.

```kotlin
data class FormState(
    val query: String = "",
    val error: String? = null,
)

sealed interface FormEvent {
    data class QueryChanged(val value: String) : FormEvent
    data object Submit : FormEvent
}

@Composable
fun SearchForm(
    state: FormState,
    onEvent: (FormEvent) -> Unit,
    modifier: Modifier = Modifier,
) {
    val focusManager = LocalFocusManager.current
    val errorMessage = state.error

    Column(
        modifier = modifier
            .fillMaxWidth()
            .imePadding(),
    ) {
        OutlinedTextField(
            value = state.query,
            onValueChange = { onEvent(FormEvent.QueryChanged(it)) },
            modifier = Modifier.fillMaxWidth(),
            label = { Text("Search") },
            isError = errorMessage != null,
            supportingText = if (errorMessage == null) null else {
                { Text(errorMessage) }
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(
                onSearch = {
                    focusManager.clearFocus()
                    onEvent(FormEvent.Submit)
                },
            ),
            singleLine = true,
        )
    }
}
```

- Put `imePadding()` on the form/screen container that must move, not on every field and not as a replacement for app-shell safe drawing.
- Make validation visible and semantic. Preserve entered text when submission fails.
- Decide whether draft values and focus restore after process recreation; record the `SavedStateHandle` or local-state owner.
- Model sheet visibility and selected content in state. Dismissal, confirmation, and back are events. Do not let both a sheet and its caller own the same visibility flag.

## Motion And Adaptation

Motion preserves meaning and ordering, not iOS frame timing. Identify what enters, exits, expands, changes emphasis, or follows a gesture; then use the smallest stable Compose transition that communicates the same relationship.

```kotlin
@Composable
fun StatusContent(
    phase: ContentPhase,
    reduceMotion: Boolean,
) {
    if (reduceMotion) {
        PhaseBody(phase)
    } else {
        AnimatedContent(
            targetState = phase,
            label = "content-phase",
        ) { targetPhase ->
            PhaseBody(targetPhase)
        }
    }
}
```

Reduced motion removes nonessential movement without hiding state changes. The loading, content, empty, success, and error states must remain perceivable in the same order. Prefer standard Compose animation APIs so Android's duration-scale setting is honored; also honor any explicit in-app reduced-motion preference.

- Key transitions by stable state or domain identity. Do not key animation to a newly allocated wrapper or restart it on unrelated recomposition.
- Hoist interruption/cancellation decisions when an interaction can reverse or replace an animation.
- Derive compact/medium/expanded layout from the project's Android window-size API at the shell boundary. Pass a small layout mode down; do not copy iPhone points, branch on device names, or let every leaf query window metrics.
- Preserve reading order and state ownership while adapting columns, panes, rail/bottom navigation, and dialog width.

## Accessibility And Automation

Interactive semantics expose a label, role, state, and at least a 48 dp target. Prefer Material controls because they already provide keyboard, focus, ripple, and many semantics; add only the semantics that the control cannot infer.

```kotlin
@Composable
fun LabeledToggle(
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Switch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        modifier = Modifier
            .sizeIn(minWidth = 48.dp, minHeight = 48.dp)
            .semantics {
                contentDescription = label
                role = Role.Switch
                stateDescription = if (checked) "On" else "Off"
            },
    )
}
```

- Give interactive icons an action label; mark decorative images with `contentDescription = null`.
- Keep heading, selected, disabled, error, progress, and collection state observable. Merge descendants only when the merged focus unit still exposes every action and state.
- Keep visual and semantic traversal order coherent after adaptive layout changes.
- External UI automation uses visible text/content descriptions or exposed test tags. Prefer user-visible handles. When a stable tag is necessary, use a domain name rather than an index and expose tags once at an appropriate root:

```kotlin
Box(Modifier.semantics { testTagsAsResourceId = true }) {
    NotificationToggle(Modifier.testTag("settings.notifications"))
}
```

Verify labels, roles, states, bounds, and handles in a fresh `dump_ui_hierarchy`; a Compose test alone does not prove external UIAutomator visibility.
