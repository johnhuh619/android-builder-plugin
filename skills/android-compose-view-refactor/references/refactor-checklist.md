Before extraction: capture current screenshots, interactions, and state ownership.
During extraction: change file boundaries and data flow only.
After extraction: prove the same visual states and interactions before cleanup.
Forbidden in the same change: redesign, copy changes, new navigation, new backend behavior.

# Behavior-Preserving Refactor Checklist

Use every gate in order. Do not draft a target file list until the before-extraction gate passes.

## Contents

- [Before extraction](#before-extraction)
- [During extraction](#during-extraction)
- [After extraction](#after-extraction)

## Before Extraction

### Runtime Baseline

- [ ] Build, install, and launch the unchanged target on an explicitly selected device.
- [ ] Fix package/activity, device profile, API, orientation, locale, theme, font scale, and deterministic fixture data.
- [ ] Capture a screenshot and fresh UI hierarchy for the initial named state.
- [ ] Perform one representative interaction through an observable handle; capture the resulting screenshot and a new hierarchy.
- [ ] Record scroll position, focus/IME behavior, sheet/dialog behavior, system and predictive back, deep-link entry, tab history, motion/reduced-motion behavior, and playback only where the screen uses them.
- [ ] Record copy, ordering, spacing relationships, colors, typography, assets, content descriptions, roles/states, enabled/selected state, 48 dp targets, and external automation handles.

Previews and compilation may help diagnose the view, but they do not satisfy this runtime baseline. If either named state or interaction cannot be reproduced, stop and make the baseline deterministic before extracting.

### Ownership Map

- [ ] List every input and state value; name its current owner, writer, reader, lifetime, and source of truth.
- [ ] Identify route arguments and deep-link inputs. Record their typed destination and validation owner.
- [ ] Decide each process-restoration case explicitly: `SavedStateHandle`, `rememberSaveable`, repository reload by stable ID, or intentionally not restored.
- [ ] Record toolbar up, system back, predictive back, transient-layer back, and per-tab history behavior. Keep existing navigation unchanged.
- [ ] Inventory each coroutine, listener, callback registration, animation, player, activity result, permission request, and Android service. Record effect keys, cancellation, cleanup, and lifetime owner.
- [ ] List every lazy list/pager key and the domain identity it represents.
- [ ] Identify existing unit, Compose UI, and external runtime test seams. Record missing seams without changing behavior yet.

Do not infer that a static screen needs no state holder. Write its explicit fixture state and event boundary so extraction has a contract. Do not propose a number of files until the ownership map shows independent responsibilities.

### Before Gate

Proceed only when both visual states, the representative interaction, and the ownership map are captured. Otherwise keep the current file boundaries.

## During Extraction

### Establish The Contract

Create or preserve the smallest explicit boundary before moving leaf UI:

```kotlin
data class ScreenState(
    val loading: Boolean = false,
    val sections: List<SectionUi> = emptyList(),
    val errorMessage: String? = null,
)

sealed interface ScreenEvent {
    data object Retry : ScreenEvent
    data object BackRequested : ScreenEvent
    data class SectionSelected(val id: String) : ScreenEvent
}

@Composable
fun FeatureRoute(
    viewModel: FeatureViewModel,
    onBack: () -> Unit,
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    FeatureScreen(
        state = state,
        onEvent = { event ->
            if (event == ScreenEvent.BackRequested) onBack() else viewModel.onEvent(event)
        },
    )
}
```

- [ ] `ScreenState` contains renderable values, not repositories, contexts, controllers, or mutable platform objects.
- [ ] The sealed `ScreenEvent` set describes current actions only. Do not invent future workflows.
- [ ] The route/state holder owns lifecycle collection and host callbacks. The pure screen and leaves receive values and event lambdas.
- [ ] The chosen state-holder lifetime matches the baseline. Use a `ViewModel` when business work, route-scoped lifetime, or `SavedStateHandle` requires it; do not create a state holder per row.
- [ ] Read typed route arguments from the navigation/`SavedStateHandle` boundary, validate them, and reload durable data by ID. Preserve the recorded restoration decision.

### Extract Only Proven Responsibilities

An extraction needs evidence from the ownership map. Valid boundaries include:

| Evidence | Boundary |
| --- | --- |
| Screen state is collected and host navigation is connected | Route composable |
| A pure hierarchy renders `ScreenState` and emits `ScreenEvent` | Screen composable |
| A repeated visual unit has a stable input/event contract | Reusable component |
| Android APIs or lifecycle resources are required | Platform adapter/state holder |
| A subtree is expensive and stable in measured recomposition review | Focused component with stable inputs |

- [ ] Start with the fewest files that express proven boundaries. Keep one-off wrappers near their owner.
- [ ] Move one responsibility at a time; build and run focused tests after each move.
- [ ] Preserve modifiers whose order changes layout, clipping, input, semantics, or drawing.
- [ ] Preserve source-owned copy, token values, asset choice, content order, and callback ordering exactly.
- [ ] Preserve stable keys for lazy lists and pagers. Remembered state must remain attached to the same domain item after reorder or insertion.
- [ ] Preserve keyed `LaunchedEffect` cancellation, `DisposableEffect` cleanup, and current-callback behavior with `rememberUpdatedState`.
- [ ] Put activity results, permissions, Android services, media control, and other platform operations behind a narrow adapter owned by the route/state holder. Leaf composables emit events only.
- [ ] Keep current navigation destinations, deep links, tab history, and back behavior. Passing callbacks instead of `NavController` is a boundary change, not permission to redesign the graph.

### Recomposition Review

- [ ] Inspect the representative interaction, lists, pager, and animated state with recomposition tooling or targeted counters when available.
- [ ] Move parsing, sorting, formatting, and object creation out of hot composable paths when evidence shows repeated work.
- [ ] Check lambda capture and effect keys before adding `remember`; use `derivedStateOf` only when its input changes more often than the derived result is read.
- [ ] Verify state/value stability from actual types. Do not add `@Stable` or `@Immutable` to silence tooling when the contract is mutable.
- [ ] Confirm extraction did not broaden collection so the whole screen recomposes for a leaf-only update.

### Deterministic Preview And Test Seams

- [ ] Add fixtures for every captured initial and interacted state plus relevant loading, empty, and error states.
- [ ] Fix fixture IDs, copy, time, locale-sensitive values, dimensions, and media placeholders. Do not call repositories, clocks, random generators, network clients, or device services from previews.
- [ ] Unit-test state-holder events, restoration decisions, cancellation, cleanup, and platform-adapter calls.
- [ ] Compose UI-test the pure screen's state rendering, semantics, stable-node behavior, and event emission.
- [ ] Keep visible text/content descriptions or exposed stable test tags for external runtime interaction.

### During Gate

Stop extraction when a baseline value, action order, semantics node, effect lifetime, or navigation outcome changes. Restore parity before moving another boundary. Do not combine a behavior fix with the structural refactor.

## After Extraction

### Behavior And Visual Proof

- [ ] Run unit and Compose UI tests, then build the extracted implementation.
- [ ] Install and launch on the same recorded target and context as the baseline.
- [ ] Recreate the initial state; capture a screenshot and fresh hierarchy.
- [ ] Repeat the same representative interaction through the same observable handle; capture the second screenshot and a new hierarchy.
- [ ] Compare before/after layout, content, typography, colors, assets, insets, scroll, focus/IME, semantics, touch bounds, and automation handles.
- [ ] Compare event order, effect cancellation/cleanup, loading/error transitions, navigation/up/system/predictive back, deep links, tab history, and process restoration where applicable.
- [ ] Exercise the `SavedStateHandle` decision by recreating the owner/process scenario or by a focused restoration test plus runtime relaunch evidence.
- [ ] Repeat the recomposition review on the representative path and record regressions or measured improvements; absence of jank by inspection is not a recomposition result.

Behavior plus visual proof requires both named screenshots, both fresh hierarchies, and the representative interaction. A deterministic preview, passing unit tests, or a debug build cannot replace this evidence.

### Cleanup Gate

- [ ] Confirm no redesign, copy change, new navigation, or backend behavior entered the diff.
- [ ] Confirm extracted files correspond to proven responsibilities and remove only structure made redundant by the extraction.
- [ ] Run all focused tests and the real runtime loop again after cleanup.
- [ ] Report changed boundaries, state/restoration/back decisions, platform adapters, stable keys, recomposition findings, preview fixtures, test seams, and artifact paths.

If parity is not proven, the refactor is incomplete; fix the structural regression before cleanup or unrelated work.

Before extraction: capture current screenshots, interactions, and state ownership.
During extraction: change file boundaries and data flow only.
After extraction: prove the same visual states and interactions before cleanup.
Forbidden in the same change: redesign, copy changes, new navigation, new backend behavior.
