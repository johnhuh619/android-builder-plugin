# Build iOS Apps Cooperation

Build Android Apps ports source-backed SwiftUI slices without taking ownership of the iOS toolchain. The handoff is evidence, not shared control of both product trees.

## Installed Path

When Build iOS Apps is installed:

```text
SwiftUI source -> Simulator evidence -> port manifest -> Compose target -> Android evidence
```

Build iOS Apps owns Xcode and Simulator operations. It builds and launches the source app, navigates to named states, captures source evidence, and identifies source structure or Liquid Glass usage through its own skills. Build Android Apps consumes those artifacts and state notes without inventing iOS tool calls.

## Supplied-Evidence Path

When Build iOS Apps is unavailable:

```text
SwiftUI source + supplied screenshots/state notes -> port manifest -> Compose target -> Android evidence
```

The fallback requires user-supplied screenshots and state notes for the initial state and one representative interaction state. Build Android Apps does not replace the missing plugin with raw Xcode, Simulator, or test-runner capture. If the supplied evidence cannot identify both states and the transition between them, the slice remains blocked.

## Ownership

| Owner | Responsibilities |
| --- | --- |
| Build iOS Apps | SwiftUI source execution, Xcode and Simulator operations, named source states, screenshots, and iOS runtime evidence. |
| Build Android Apps | Native Compose target files, Gradle, ADB, emulator lifecycle, Android screenshots and UI hierarchy, interaction evidence, and Android-native system substitutions. |
| User/reviewer | Explicit source and target roots, supplied fallback evidence, device context, acceptance of intentional differences, and permission for any product-repository manifest. |

Neither plugin silently edits the other platform. Build Android Apps treats the iOS tree as read-only. Build iOS Apps hands source evidence back rather than editing the Android target. When the user explicitly requests a change on the other platform, hand it to that platform's owner as a separate task.

## Evidence Handoff

For each selected vertical slice, hand off:

- source root and relevant SwiftUI files;
- source device, orientation, locale, theme, font scale, and deterministic state notes;
- named initial and interacted screenshots;
- the interaction connecting those states;
- app-owned layout, color, typography, content, assets, and motion observations;
- platform-owned iOS behavior that needs an Android-native substitution; and
- source-confirmed Liquid Glass markers or an explicit user request, when applicable.

Build Android Apps records the handoff in the lightweight manifest below the session `outputDir`, implements one isolated slice, and returns Android build, launch, screenshot, fresh hierarchy, interaction, second-state, and intentional-difference evidence. Review that evidence before requesting the next slice.
