---
name: android-compose-ui-patterns
description: Build and refactor Jetpack Compose UI with state, navigation, effects, theming, accessibility, previews, lists, forms, and automation-friendly semantics guidance.
---

# Android Compose UI Patterns

Use this skill when implementing, reviewing, or refactoring Native Android UI built with Jetpack Compose.

## Default Workflow

1. Read nearby composables, state holders, navigation setup, theme files, and existing preview patterns before proposing changes.
2. Identify the screen state owner: caller state, `ViewModel`, repository-backed state, or local ephemeral state.
3. Keep composables small enough that state inputs, events, and visual output are obvious.
4. Put one-off side effects in lifecycle-aware APIs such as `LaunchedEffect`, `DisposableEffect`, `rememberUpdatedState`, or `viewModelScope`.
5. Preserve existing Material version and app theme conventions.
6. Add accessibility semantics for controls, images, tabs, lists, form fields, and error states.
7. Add stable automation handles when useful: visible text, `contentDescription`, or `Modifier.testTag`.
8. When external UIAutomator access needs test tags, recommend `Modifier.semantics { testTagsAsResourceId = true }` at an appropriate root.
9. Prefer previews for reusable components and screens with deterministic sample state.
10. Use `android-debugger-agent` or `android-emulator-browser` for runtime verification.

## State And Events

- Prefer unidirectional data flow: state flows down, events flow up.
- Keep screen state in immutable data classes when the screen has loading, content, empty, and error states.
- Keep transient UI state local when it does not need process survival or business logic.
- Avoid passing `NavController` through leaf composables; pass event lambdas instead.
- Avoid launching coroutines directly from composable bodies.

## Navigation

- Keep route construction centralized.
- Prefer typed route helpers when the project already uses them.
- Keep screen composables independent from navigation framework details.
- Verify deep links and back behavior when navigation changes.

## Effects

- Use `LaunchedEffect(key)` for lifecycle-bound work triggered by stable keys.
- Use `DisposableEffect(key)` when registering listeners or callbacks that need cleanup.
- Use `rememberUpdatedState` when a long-lived effect needs the latest callback.
- Do not use `GlobalScope`.

## Lists And Forms

- Provide stable keys for lazy list items when item identity exists.
- Keep expensive item formatting outside item lambdas when possible.
- Preserve scroll state when the surrounding screen state changes.
- Put validation state next to the field model.
- Expose error text to accessibility services.

## Accessibility And Automation Semantics

- Interactive icons need `contentDescription` unless the surrounding text already labels the action.
- Decorative images should use `contentDescription = null`.
- Merge semantics only when it improves the accessibility focus model.
- Do not hide important state from semantics.
- For UIAutomator-based black-box automation, visible text and content descriptions are the most reliable handles.
- `Modifier.testTag` becomes useful to external automation only when test tags are exposed as resource ids.

## Runtime Verification

Use this sequence after a Compose UI change:

1. Build with `assemble_debug`.
2. Install and launch with `android-debugger-agent`.
3. Start a browser mirror with `android-emulator-browser` when visual iteration matters.
4. Capture `screenshot` and `dump_ui_hierarchy` when checking accessibility or automation handles.
5. If a Compose element is visible but missing from hierarchy, inspect semantics exposure before changing tap coordinates.

## Output Expectations

When reporting Compose work, include:

- Files changed.
- State ownership decision.
- Navigation or side-effect changes.
- Accessibility and automation handles added or preserved.
- Verification commands and artifacts.
