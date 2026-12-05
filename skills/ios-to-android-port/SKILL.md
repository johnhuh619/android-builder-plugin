---
name: ios-to-android-port
description: Use when porting a native SwiftUI screen or short interaction flow to a native Jetpack Compose Android app from Build iOS Apps evidence or supplied screenshots and state notes.
---

# iOS To Android Port

Port one source-backed vertical slice at a time. Read the [workflow](references/workflow.md) and [port manifest](references/port-manifest.md) before starting.

## Required Route

Follow this sequence without skipping or combining gates:

```text
source inventory
-> Build iOS Apps capture or supplied-screenshot fallback
-> app-owned/platform-owned split
-> outputDir port manifest
-> one vertical slice
-> Android doctor/project/emulator
-> Compose implementation
-> build/install/launch
-> screenshot and fresh hierarchy
-> representative interaction and second evidence state
-> intentional-difference record
-> next slice only after evidence review
```

1. Inventory reachable source screens, named states, transitions, gestures, assets, and system integrations. Keep the SwiftUI source read-only.
2. When Build iOS Apps is installed, hand all Xcode and Simulator capture to it. When it is unavailable, require SwiftUI source plus supplied screenshots and state notes; do not replace that fallback with direct Xcode or Simulator commands.
3. Record the app-owned/platform-owned split before implementation. App-owned observations cover layout, color, typography, content, and motion. Platform-owned observations cover system bars, insets, navigation and back behavior, controls, keyboard, accessibility, and other OS behavior.
4. Create the lightweight manifest below an explicit output directory (`outputDir`) agreed with the user. Do not add it to a product repository unless the user asks.
5. Select exactly one vertical slice: one screen or short interaction flow with named initial and interacted source states. Refuse a direct full-app, one-pass port and do not infer an existing Android product tree as the target.
6. Use [android-project-scaffolding](../android-project-scaffolding/SKILL.md). Run `android_doctor`, inspect the destination, then use `detect_project` for an explicitly approved existing project or `scaffold_compose_app` for a missing or empty isolated target. Once project, module, application ID, AVD, and output directory are known, call `ensure_emulator` for the explicit AVD and keep whether it returned `owned: true`. Whether the slice succeeds or fails, finish by calling `stop_emulator` for that exact AVD only when the result was `owned: true`. Never stop a reused or otherwise unowned emulator.
7. Implement the slice with [android-compose-ui-patterns](../android-compose-ui-patterns/SKILL.md). Keep state and events explicit at the screen boundary. When the source uses Liquid Glass or another iOS-only material, substitute an Android-native surface and record it as an intentional difference.
8. Use [android-debugger-agent](../android-debugger-agent/SKILL.md) and call `assemble_debug`, `find_apk`, `install_apk`, and `launch_app` separately, or `build_install_launch` when the module and package are unambiguous. Stop on any failed step.
9. Recreate the initial state, call `wait_for_ui` for an element of that state, then call `screenshot` and `dump_ui_hierarchy` to new artifact paths. The hierarchy must be fresh for this state.
10. Exercise one representative interaction with an observable element or a current input primitive such as `tap_element`, `type_text`, `press_key`, or `swipe`. Call `wait_for_ui` for the resulting state, then capture a second `screenshot` and a second fresh `dump_ui_hierarchy` at new paths.
11. Review both Android states against their source evidence. Record accepted Android substitutions and all intentional differences with reasons. Do not invent pixel scores or thresholds, and do not claim the next slice until the evidence and differences are reviewed.

## Ownership And Stop Rules

- Build iOS Apps owns iOS build, launch, Simulator navigation, and source evidence. Build Android Apps owns Compose, Gradle, ADB, emulator work, Android evidence, and Android-native substitutions. Neither plugin silently edits the other platform.
- Use an isolated Android target unless the user explicitly names and approves an existing target. Never move from one slice to a full-app implementation in the same pass.
- Require build and launch success, the initial screenshot plus fresh hierarchy, the representative interaction plus second screenshot and fresh hierarchy, and reviewed intentional differences before opening another slice.
- Stop at missing source evidence, an unsafe target, a failed build or launch, an unobservable interaction, or stale/missing evidence. Report the blocked state instead of filling the gap with an assumed compound operation.
