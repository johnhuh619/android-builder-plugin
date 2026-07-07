---
name: android-compose-ui-patterns
description: Build and refactor Jetpack Compose UI with state, navigation, effects, theming, accessibility, and automation-friendly semantics guidance.
---

# Android Compose UI Patterns

This skill is a Phase 2 expansion point. In Phase 1, use it only for design guidance and code review notes. For running apps, collecting logs, screenshots, or interacting with devices, use `android-debugger-agent`.

## Guidance

- Read nearby Compose code before proposing patterns.
- Prefer explicit state ownership and small composables.
- Keep side effects in lifecycle-aware APIs such as `LaunchedEffect`, `DisposableEffect`, and ViewModel scopes.
- Prefer accessible text, `contentDescription`, and semantics that also improve UI automation.
- Use `Modifier.testTag` for stable test handles when the project already follows that convention.
