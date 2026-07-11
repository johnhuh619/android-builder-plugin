# Port Workflow

Use this workflow to coordinate source evidence and Android implementation without crossing platform ownership.

## Cooperative Paths

When Build iOS Apps is installed:

```text
SwiftUI source -> Simulator evidence -> port manifest -> Compose target -> Android evidence
```

When Build iOS Apps is unavailable:

```text
SwiftUI source + supplied screenshots/state notes -> port manifest -> Compose target -> Android evidence
```

Build iOS Apps owns Xcode and Simulator operations, including source build, launch, navigation, and capture. Build Android Apps does not prescribe or run replacement iOS commands. The unavailable path begins only when the user supplies screenshots and state notes for the named source states; missing interaction evidence blocks that slice.

## Slice Gates

1. Inventory source files, screens, states, transitions, gestures, assets, and system integrations without editing the SwiftUI tree.
2. Name an initial source state and one state reached by a representative interaction. Record an artifact path and state notes for each.
3. Split observations before implementation:
   - App-owned: layout, color, typography, content, assets, motion, and interaction meaning.
   - Platform-owned: system bars, insets, navigation and back behavior, controls, feedback, keyboard, accessibility, and other OS behavior.
4. Choose an explicit session `outputDir`, create the [port manifest](port-manifest.md) below it, and select exactly one vertical slice. Keep the manifest out of product repositories unless the user requests it there.
5. Use an isolated missing or empty Android destination by default. Enter an existing Android product project only when the user explicitly names and approves it; never infer a real product tree from proximity to the source.
6. Route target setup through `android-project-scaffolding`: diagnose with `android_doctor`, inspect with `detect_project`, use `scaffold_compose_app` only for a safe new destination, and set known values with `set_session_defaults`. After it succeeds, enter a finally-guarded block that includes `ensure_emulator` and all remaining slice work. Capture the `ensure_emulator` result and retain whether it returned `owned: true`. In cleanup, call `stop_emulator` for the exact AVD only when that result returned `owned: true`. Never stop a reused or otherwise unowned emulator. Use a nested finally to call `clear_session_defaults`. Clear session defaults on both success and failure, including when emulator cleanup fails.
7. Route every slice through `android-compose-ui-patterns`. Route ownership and evidence-backed extraction through `android-compose-view-refactor`. Use `android-liquid-glass-porting` only when its source-code gate or an explicit user request activates it.
8. Build and run with separate `assemble_debug`, `find_apk`, `install_apk`, and `launch_app` calls. Preserve each failure as the current slice result instead of continuing optimistically.
9. At the initial Android state, write a new `screenshot` artifact and a fresh `dump_ui_hierarchy` artifact. A preview, successful build, old hierarchy, or browser mirror frame does not replace either artifact.
10. Perform the named representative interaction. Prefer `find_ui_element` plus `tap_element` for an observable element; use `swipe`, `type_text`, or `press_key` when that is the source-backed action. Then write a second screenshot and a second fresh hierarchy to new paths.
11. Review source and Android evidence side by side. Check app-owned layout, color, typography, content, assets, motion, and interaction meaning while accepting deliberate Android-owned behavior. Record every accepted difference and its reason in `intentionalDifferences`.

## Advance Gate

Open the next slice only when the current manifest records:

- build and launch success;
- the initial Android screenshot and fresh hierarchy;
- the representative interaction and resulting screenshot plus fresh hierarchy;
- the app-owned/platform-owned split;
- the implementation files and interaction used; and
- reviewed intentional differences, including Android-native substitutions.

Do not port the reachable app in one uninterrupted pass. Do not use numerical pixel thresholds as proof. When evidence is incomplete or a primitive fails, stop at the current slice and report the exact missing artifact or failed operation.

## Ownership Boundary

Build Android Apps owns the Compose target, Gradle, ADB, emulator lifecycle, Android evidence, and Android-native substitutions. Build iOS Apps owns iOS source execution and Simulator evidence. Neither plugin silently changes files owned by the other platform; a requested cross-platform edit is handed to the owning plugin as a separate task.
