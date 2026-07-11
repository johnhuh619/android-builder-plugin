# Build Android Apps Plugin

## Lean Porting Core

Build Android Apps is a personal Codex plugin for evidence-backed iOS-to-Android porting and conventional native Android development. It creates or enters Jetpack Compose projects, runs the current Gradle and Android device workflow, and verifies one reviewed vertical slice with initial and interacted runtime evidence. See the [representative SwiftUI-to-Compose acceptance run](docs/porting/lean-porting-acceptance.md).

When Build iOS Apps is installed, it owns SwiftUI execution and Simulator capture. Without it, the port starts from SwiftUI source plus supplied screenshots and state notes. Build Android Apps owns the Compose target, Gradle, ADB, emulator, Android evidence, and Android-native substitutions. See [Build iOS Apps cooperation](docs/porting/build-ios-apps-cooperation.md).

## Focused Skills

Lean Porting Core is organized around five focused skills:

- [iOS to Android port](skills/ios-to-android-port/SKILL.md): route one source-backed vertical slice and its evidence gates.
- [Android project scaffolding](skills/android-project-scaffolding/SKILL.md): diagnose and enter an existing project or create a locked Compose project in a safe destination.
- [Android Compose UI patterns](skills/android-compose-ui-patterns/SKILL.md): translate layout, state, navigation, input, motion, accessibility, and optional media behavior.
- [Android Compose view refactor](skills/android-compose-view-refactor/SKILL.md): preserve observed behavior while establishing explicit state, event, and ownership boundaries.
- [Android Liquid Glass porting](skills/android-liquid-glass-porting/SKILL.md): map confirmed or explicitly requested Liquid Glass intent through an Android-owned API and tonal fallback.

Existing runtime skills remain available:

- [Android debugger agent](skills/android-debugger-agent/SKILL.md) for build, install, launch, logcat, screenshots, hierarchy, and repeatable input.
- [Android emulator browser](skills/android-emulator-browser/SKILL.md) for a managed browser-visible mirror while retaining durable screenshot and hierarchy artifacts.

The performance-audit, memory-leak, and release-build skills remain compatible focused guides outside the Lean Porting Core acceptance gate.

## Porting Quick Start

Provide the SwiftUI source root, an isolated Android destination, application ID, explicit AVD, session `outputDir`, and fixed orientation, locale, theme, and font scale. Then ask Codex:

```text
Use Build Android Apps to port one evidence-backed SwiftUI vertical slice to native Compose. Use Build iOS Apps for source capture when available; otherwise use my supplied screenshots and state notes. Record the manifest below outputDir and stop for review after the initial and interacted Android evidence states.
```

The workflow inventories source states, separates app-owned and platform-owned behavior, writes a lightweight manifest, implements one slice, builds and launches it, captures an initial screenshot plus fresh hierarchy, exercises one representative interaction, captures the second state, and records intentional differences before another slice begins.

## New Project Quick Start

Provide a missing or empty destination, project name, application ID, explicit AVD, and session `outputDir`. Then ask Codex:

```text
Use Build Android Apps to scaffold a native Compose app, build the untouched project, implement this screen with Android Compose UI patterns, launch it on my selected AVD, and capture screenshot and UI hierarchy evidence for one representative interaction.
```

The Android-only path uses the same project, build, runtime, inspection, and iteration primitives. It does not create a port manifest or require iOS evidence.

## Evidence Gate

A completed slice records:

- an explicit source and target context;
- app-owned and platform-owned observations;
- successful build, install, and launch;
- an initial Android screenshot and fresh UI hierarchy;
- one representative interaction and a second screenshot plus fresh hierarchy; and
- reviewed intentional Android differences with reasons.

Evidence review is qualitative and source-backed. Platform-native typography, insets, controls, feedback, keyboard, accessibility, and back behavior remain Android-owned.

## Phase Compatibility

Phase 1 established the debugger core: Gradle project detection and tasks, debug APK discovery, ADB device selection, install and launch, bounded or streaming logcat, screenshot and UIAutomator artifacts, and explicit input actions.

Phase 2 added validated session defaults, managed AVD lifecycle, browser-visible emulator mirroring, durable artifact protections, and hierarchy-assisted interaction. Those workflows remain supported and supply the runtime foundation for Lean Porting Core.

The earlier Phase 2 expansion plans remain historical compatibility records. Lean Porting Core keeps the completed foundation and focuses current delivery on native Compose scaffolding, reviewed vertical slices, and existing runtime evidence primitives.

## Development

Install dependencies, run tests, and build the MCP server:

```bash
npm --prefix mcp-server install
npm --prefix mcp-server test
npm --prefix mcp-server run build
```

Validate the plugin and the five focused skills:

```bash
for skill in ios-to-android-port android-project-scaffolding android-compose-ui-patterns android-compose-view-refactor android-liquid-glass-porting; do
  python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py "skills/$skill"
done
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Live workflows require the Android SDK and an explicitly selected device or AVD. Use the [host handoff guide](docs/handoff/2026-07-09-host-handoff.md) when moving development between machines; Phase 1 and Phase 2 plans remain under [docs/superpowers/plans](docs/superpowers/plans/).
