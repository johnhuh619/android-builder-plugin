---
name: android-compose-ui-patterns
description: Use when implementing or reviewing native Jetpack Compose UI, translating SwiftUI screens to Android, or deciding Compose layout, state, navigation, input, motion, accessibility, media playback, and runtime verification behavior.
---

# Android Compose UI Patterns

Translate one observed screen or short interaction flow at a time. Preserve app-owned content, hierarchy, color, typography, assets, and interaction meaning while using Android-owned navigation, system bars, insets, accessibility, and back behavior.

## Routing Index

Read the references needed for the current concern; do not load optional media guidance for a screen without playback.

| Source concern | Android decision | Reference |
| --- | --- | --- |
| App shell and insets | Use `Scaffold`, edge-to-edge content, and one system-bar/inset owner. | [App shell and component index](references/component-index.md) |
| Navigation and back | Use Navigation Compose, typed routes, and Android system/predictive back. | [State and navigation](references/state-navigation.md) |
| State and effects | Use immutable `ScreenState`, sealed `ScreenEvent`, `StateFlow` lifecycle collection, and keyed effects. | [State and navigation](references/state-navigation.md) |
| Lists and pagers | Use lazy containers, stable domain keys, and explicit active-page state. | [Layout, input, motion, and accessibility](references/layout-input-motion.md) |
| Forms and focus | Own field state, focus, validation, and IME actions at the screen boundary. | [Layout, input, motion, and accessibility](references/layout-input-motion.md) |
| Motion and adaptation | Preserve transition meaning, honor reduced motion, and adapt by Android window size. | [Layout, input, motion, and accessibility](references/layout-input-motion.md) |
| Accessibility | Expose label, role, state, 48 dp targets, and observable automation handles. | [Layout, input, motion, and accessibility](references/layout-input-motion.md) |
| Media3 playback | Give a controller/state holder player ownership; play only the active page. | [Optional Media3 playback](references/media3.md) |
| Verification | Build, install, launch, capture screenshots and hierarchy, then exercise an interaction. | [Runtime verification](references/verification.md) |

## Implementation Contract

1. Inspect the source state and nearby Android conventions before choosing components. Record which details are app-owned and which are platform behavior.
2. Keep route composables responsible for state collection and host callbacks. Keep screen and leaf composables free of `NavController`, repositories, players, and lifecycle ownership.
3. Represent every implemented visual state with explicit immutable data. Route user actions through events, including static first-pass ports, so later data work does not rewrite the UI boundary.
4. Apply system insets once at the app shell. Apply input-specific IME handling only at the form boundary; never copy iOS safe-area values or frame timing.
5. Build on the project's existing Material, Navigation, lifecycle, image, and media versions. Do not introduce a second framework for a pattern the project already owns.
6. Treat previews as deterministic development fixtures, not runtime evidence. Completion requires the linked Verification workflow with an initial and interacted state.

## Boundaries

- Prefer Android-native ripple, typography metrics, navigation affordances, focus behavior, and system back while preserving the product's identity.
- Use optional Media3 guidance only for prerecorded local or remote playback present in the selected slice.
- Use `android-debugger-agent` for build/install/launch and durable artifacts. Use `android-emulator-browser` for browser-visible iteration, then capture fresh screenshots and UI hierarchy through debugger tools.
- Stop on a build, launch, hierarchy, or representative-interaction failure. Report the failing state instead of claiming the screen is verified.

## Completion Record

Report the state owner, navigation/back decision, effect keys and cleanup, stable identities, focus/IME behavior, reduced-motion/adaptation decision, accessibility and automation semantics, and paths for runtime evidence from both visual states.
