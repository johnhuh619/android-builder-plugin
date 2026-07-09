# Build Android Apps Plugin Design

Date: 2026-07-07
Status: Approved for Phase 1 implementation
Audience: AI implementation agents

## Purpose

Create a personal Codex plugin named `build-android-apps` that helps build, run, inspect, and debug Native Android apps. The plugin starts as a personal plugin under `C:\Users\Jaewon\plugins\build-android-apps`, but its internal layout must remain portable enough to move into a standalone repository later.

The plugin should eventually reach parity with the broad shape of `build-ios-apps`: debugger workflow, emulator/device workflow, UI implementation guidance, performance work, memory diagnostics, and release build guidance. Delivery is phased.

## Goals

- Support Native Android apps first: Kotlin, Gradle, Jetpack Compose, and XML Views where present.
- Support Windows, macOS, and Linux from the start.
- Include a Node/TypeScript MCP server in Phase 1.
- Provide real tool-based debugging value in Phase 1, not only written guidance.
- Keep the plugin repo-friendly: no hard-coded user paths inside plugin code.
- Maintain two design documents:
  - This checklist-style AI design document.
  - A separate rationale document for human developer context.

## Non-goals

- React Native, Flutter, and Kotlin Multiplatform are not first-class Phase 1 targets.
- Compose test rule based instrumentation automation is not Phase 1.
- Browser-based real-time Android emulator mirroring is not Phase 1.
- Perfetto, Macrobenchmark, LeakCanary heap analysis, and release signing automation are not Phase 1.
- The plugin must not silently delete app data, uninstall apps, or mutate system Android SDK configuration.

## Target Layout

```text
build-android-apps/
  .codex-plugin/plugin.json
  .mcp.json
  README.md
  assets/
  docs/
    superpowers/
      specs/
        2026-07-07-build-android-apps-design.md
        2026-07-07-build-android-apps-rationale.md
  skills/
    android-debugger-agent/
      SKILL.md
    android-compose-ui-patterns/
      SKILL.md
    android-performance-audit/
      SKILL.md
    android-memory-leaks/
      SKILL.md
    android-release-build/
      SKILL.md
    android-emulator-browser/
      SKILL.md
  mcp-server/
    package.json
    tsconfig.json
    src/
      index.ts
```

## Phase Plan

### Phase 1: Debugger Core

Primary skill: `android-debugger-agent`

Required capabilities:

- Detect Gradle root.
- Detect Android app modules.
- Infer `applicationId` candidates.
- Prefer Gradle wrapper over system Gradle.
- Run Gradle tasks.
- Build debug APK.
- Find APK outputs.
- List connected devices.
- Distinguish emulator and physical devices where possible.
- Install APK.
- Launch app by explicit package/activity or launch intent.
- Capture bounded logcat output.
- Summarize crash/error logs.
- Capture screenshot artifacts.
- Dump UI hierarchy through UIAutomator/Accessibility.
- Find UI elements by text, resource id, content description, class, and bounds.
- Tap found elements by bounds center.
- Support basic input actions: tap, type text, swipe, key event.
- Return structured failures with classification and next actions.

Excluded from Phase 1:

- Real-time browser mirror.
- Compose instrumentation test API automation.
- Perfetto analysis.
- LeakCanary heap dump analysis.
- Release signing setup.

### Phase 2: Compose + Browser Mirror

Primary skills:

- `android-compose-ui-patterns`
- `android-emulator-browser`

Required capabilities:

- Provide Compose state, Navigation, effects, previews, theming, list, form, and accessibility guidance.
- Include Compose semantics guidance for UI automation and accessibility.
- Implement a managed browser-visible mirror using ADB screencap frames served by the MCP server.
- Keep the mirror provider boundary small enough to replace the frame source with `scrcpy`, WebRTC, or another provider in a later phase.
- Add screenshot-based QA workflows.

### Phase 3: Performance + Memory

Primary skills:

- `android-performance-audit`
- `android-memory-leaks`

Required capabilities:

- Guide lint, Baseline Profiles, Macrobenchmark, startup, rendering, and jank work.
- Guide Perfetto trace capture and interpretation.
- Guide LeakCanary setup, retained object triage, and lifecycle leak investigation.

### Phase 4: Release + Ecosystem

Primary skill: `android-release-build`

Required capabilities:

- Validate release build tasks.
- Check versioning and release artifacts.
- Guide signing config review without exposing secrets.
- Guide `bundletool` based AAB validation.
- Add limited detection and caveats for KMP, React Native, and Flutter.

## Phase 1 MCP Server

Server name: `androidbuildmcp`

Implementation: Node/TypeScript.

Initial `.mcp.json` should point to the plugin-local MCP server during development. The design must allow future replacement with an npm package command such as `npx -y androidbuildmcp@latest mcp`.

### Tool Groups

Project tools:

- `detect_project`
- `list_gradle_tasks`
- `get_app_modules`

Build tools:

- `run_gradle`
- `assemble_debug`
- `run_unit_tests`
- `run_instrumented_tests`

Device tools:

- `list_devices`
- `get_device_info`

App tools:

- `find_apk`
- `install_apk`
- `launch_app`
- `clear_app_data`
- `uninstall_app`

Log tools:

- `start_logcat`
- `stop_logcat`
- `capture_logcat`
- `summarize_crash_logs`

UI tools:

- `screenshot`
- `dump_ui_hierarchy`
- `find_ui_element`
- `tap`
- `tap_element`
- `type_text`
- `swipe`
- `press_key`

### MCP Tool Principles

- Tools accept explicit inputs such as `cwd`, `deviceId`, `module`, `variant`, and `packageName`.
- `detect_project` results may be reused, but must not be the only way to provide context.
- External commands must be run with `spawn(file, args)` or equivalent argument-array execution.
- Tools must enforce timeouts and output limits.
- Destructive actions are exposed only as explicit tools: `clear_app_data`, `uninstall_app`.
- No workflow should automatically clear data or uninstall as a fallback.
- Multiple connected devices require explicit `deviceId`.
- Long-running processes must be tracked by session id or process id and have stop tools.
- Full command output should be written to artifacts where useful; tool responses should return tails and paths.
- Sensitive values should be masked in summaries.

## Android UI Automation Strategy

Phase 1 uses UIAutomator/Accessibility hierarchy for black-box automation from outside the app process.

Important distinction:

- Compose UI is the first-class modern UI target.
- Compose tests use the Compose semantics tree directly inside instrumentation tests.
- The MCP server operates outside the app through `adb`.
- External `adb` automation can access UIAutomator/Accessibility hierarchy.
- `uiautomator dump` emits that hierarchy as XML, so the MCP server parses XML as an interchange format, not because the app is assumed to use XML layouts.

Compose-specific Phase 1 guidance:

- Prefer visible text, `contentDescription`, and accessibility semantics.
- Prefer stable handles exposed through `Modifier.testTag` when `testTagsAsResourceId = true` is set high in the composable hierarchy.
- When elements are missing from hierarchy, collect screenshot and hierarchy artifacts and report that semantics/accessibility exposure may be insufficient.
- Compose instrumentation test APIs are reserved for Phase 2 or later because they require test harness integration.

## Skill Design

### `android-debugger-agent`

Triggers:

- Build or run an Android app.
- Install or launch an APK.
- Inspect logcat.
- Diagnose a crash.
- Reproduce behavior on an emulator or physical device.
- Interact with visible UI.

Default workflow:

1. Run `detect_project`.
2. Run `list_devices`.
3. If multiple devices exist, require explicit `deviceId`.
4. Run `assemble_debug` unless the user requested a different task.
5. Run `find_apk`.
6. Run `install_apk`.
7. Run `launch_app`.
8. Run `capture_logcat`.
9. Run `screenshot`.
10. Run `dump_ui_hierarchy`.
11. Use `find_ui_element` and `tap_element` for UI interaction when requested.
12. Summarize build output, logcat, screenshot path, hierarchy path, and next action.

Failure workflow:

1. Read the MCP failure classification.
2. Collect relevant artifacts where available.
3. Present one to three grounded cause hypotheses.
4. Do not run destructive fixes without explicit user approval.
5. Re-run the same failing verification after any fix.

### `android-compose-ui-patterns`

Triggers:

- Implement or refactor Compose UI.
- Discuss navigation, state ownership, side effects, previews, accessibility, semantics, theming, lists, or forms.

Role:

- Read nearby project patterns before recommending changes.
- Prefer small composables, explicit state ownership, stable navigation models, and accessible semantics.
- Include automation-friendly semantics guidance when appropriate.

### `android-performance-audit`

Triggers:

- Slow startup.
- Janky scrolling or rendering.
- Suspected excessive recomposition.
- Benchmarking or profiling request.

Role:

- Guide static checks, measurement setup, and before/after evidence.
- Use lint, Baseline Profiles, Macrobenchmark, and Perfetto where appropriate by phase.

### `android-memory-leaks`

Triggers:

- Growing memory usage.
- Activity, Fragment, ViewModel, coroutine, listener, or context leak suspicion.
- LeakCanary or heap dump triage.

Role:

- Guide leak reproduction and evidence capture.
- Focus on lifecycle ownership and retained references.

### `android-release-build`

Triggers:

- Release APK or AAB build.
- Signing, versioning, R8/ProGuard, mapping file, Play preflight.

Role:

- Validate release build flow.
- Avoid exposing secrets.
- Guide artifact checks.

### `android-emulator-browser`

Triggers:

- User wants to see or interact with Android emulator through Codex browser.

Role:

- Phase 2+ only.
- Evaluate and document browser mirror strategy.

## Error Classifications

Phase 1 MCP tools should classify failures into these initial categories:

- `GRADLE_NOT_FOUND`
- `ANDROID_SDK_NOT_FOUND`
- `NO_DEVICES`
- `MULTIPLE_DEVICES`
- `DEVICE_OFFLINE`
- `GRADLE_BUILD_FAILED`
- `APK_NOT_FOUND`
- `ADB_INSTALL_FAILED`
- `APP_LAUNCH_FAILED`
- `LOGCAT_CAPTURE_FAILED`
- `UI_HIERARCHY_UNAVAILABLE`
- `UI_ELEMENT_NOT_FOUND`
- `COMMAND_TIMEOUT`

Failure responses should follow this shape:

```json
{
  "ok": false,
  "command": "adb install ...",
  "exitCode": 1,
  "stdoutTail": "...",
  "stderrTail": "...",
  "classification": "ADB_INSTALL_FAILED",
  "nextActions": [
    "Check whether the package is already installed with a conflicting signature.",
    "Retry after uninstall only if the user approves data removal."
  ]
}
```

## Testing Requirements

### Plugin Validation

- `.codex-plugin/plugin.json` validates.
- Personal marketplace entry is valid when created.
- Codex displays the plugin as `Build Android Apps`.
- `.mcp.json` points to the local MCP server.
- Skill metadata loads.

### MCP Unit Tests

Required test targets:

- Gradle project detection.
- Android module detection.
- `applicationId` inference.
- APK path discovery.
- `adb devices` output parsing.
- Device info parsing.
- UIAutomator XML parsing.
- Bounds parsing.
- UI element matching.
- Crash log summarization.
- Timeout behavior.
- Output truncation.
- Secret masking.
- Windows, macOS, and Linux path handling.

### Integration Smoke Test

Run on a machine with Android SDK and at least one emulator or device:

1. `detect_project`
2. `list_devices`
3. `assemble_debug`
4. `find_apk`
5. `install_apk`
6. `launch_app`
7. `capture_logcat`
8. `screenshot`
9. `dump_ui_hierarchy`
10. `find_ui_element`
11. `tap_element`

## Phase 1 Acceptance Criteria

Phase 1 is complete only when all items are true:

- A single Android app module project is detected.
- Gradle wrapper is preferred when present.
- Debug APK builds successfully in a sample project.
- Built APK path is found.
- Connected emulator or physical device is listed.
- Multiple devices are not selected implicitly.
- APK is installed and launched.
- logcat crash/error output is summarized.
- Screenshot artifact is saved.
- UI hierarchy artifact is saved.
- Text, resource id, or content description based element lookup works.
- Found element can be tapped by bounds center.
- Failures return classification and next actions.
- Destructive actions are never invoked implicitly.
- Unit tests cover parsers and safety helpers.
- Cross-platform path handling is tested.

## Decision Log

- 2026-07-07: Chose a phased full-plugin strategy instead of a small-only MVP.
- 2026-07-07: Chose cross-platform support from the start.
- 2026-07-07: Chose Native Android as the first-class target.
- 2026-07-07: Chose Phase 1 MCP server inclusion.
- 2026-07-07: Chose Node/TypeScript for the MCP server.
- 2026-07-07: Chose personal plugin location first, with repo-friendly internal layout.
- 2026-07-07: Chose Phase 1 UI hierarchy automation, but not browser mirroring.
- 2026-07-07: Clarified that UIAutomator XML parsing is an external automation format, not an assumption that apps use XML layouts.
- 2026-07-07: Chose two design docs: checklist-style design for AI agents and rationale-style explanation for human developers.
- 2026-07-09: Chose ADB screencap over `scrcpy` as the first browser mirror provider because it is browser-native, dependency-light, and easier to manage as an MCP-owned session. The tool contract stays provider-neutral for a future higher-FPS implementation.
