---
name: android-compose-view-refactor
description: Use when splitting or reorganizing a large SwiftUI-to-Compose screen or existing Jetpack Compose view while its visual states, interactions, navigation, and backend behavior must remain unchanged.
---

# Android Compose View Refactor

Refactor only from observed behavior. File count is an outcome of proven ownership boundaries, not a starting goal.

## Non-Negotiable Sequence

1. **Before extraction:** Complete the [before-extraction gate](references/refactor-checklist.md#before-extraction). Capture current screenshots, representative interactions, fresh hierarchy, and state ownership before proposing files.
2. **During extraction:** Complete the [during-extraction gate](references/refactor-checklist.md#during-extraction). Change file boundaries and data flow only; keep copy, styling, navigation, platform behavior, and backend effects fixed.
3. **After extraction:** Complete the [after-extraction gate](references/refactor-checklist.md#after-extraction). Prove the same initial and interacted visual states and behavior before cleanup.

If the before evidence is missing, keep the view intact. A static screen, a plausible architecture sketch, a deterministic preview, or a successful build is not evidence that an eager split preserves behavior.

## Required Target Contract

- Define one immutable `ScreenState` containing every renderable state, including loading, content, empty, error, selection, sheet, and input state that the screen owns.
- Define one sealed `ScreenEvent` boundary for user and host actions. Static fixture data does not remove this contract.
- Name the state-holder owner and lifetime. Keep route collection lifecycle-aware and keep leaf composables free of repositories, `NavController`, and lifecycle resources.
- Record a `SavedStateHandle` decision for route arguments, process restoration, drafts, selection, scroll, sheet state, and any deep-link input. Use it only for small restorable values; reload durable models by stable ID.
- Put Android services, activity results, permissions, and other platform calls behind a platform adapter boundary owned outside leaf UI.
- Preserve lazy identity with stable keys from the domain. Never substitute indexes because a file moved.
- Perform a recomposition review after boundaries settle: check state stability, callback capture, effect keys, expensive work, and lazy item identity before adding optimization annotations.
- Provide a deterministic preview fixture for every captured visual state; fixtures must not depend on time, randomness, network, device services, or real media.
- Preserve a unit/UI test seam: state-holder event tests, pure screen rendering/semantics tests, and real runtime behavior plus visual proof.

## Extraction Decisions

Extract only when evidence identifies at least one independent responsibility: a reusable visual component, a state/event contract, a platform adapter, a navigation route boundary, or an expensive stable subtree with a measurable recomposition reason. Do not create one file per small composable, split by arbitrary line count, or introduce speculative layers for future backend work.

Keep effects with their true owner. A moved `LaunchedEffect` keeps the same stable key and cancellation behavior; a moved `DisposableEffect` keeps matching cleanup; long-lived callbacks use `rememberUpdatedState` when restart is not intended.

## Completion Record

Report the baseline artifact paths, extracted responsibilities, `ScreenState`/`ScreenEvent` owner, `SavedStateHandle` and back decisions, platform adapter, stable keys, recomposition findings, preview fixtures, test seams, and before/after runtime evidence. List any intentional platform difference; list no redesign as refactor work.
