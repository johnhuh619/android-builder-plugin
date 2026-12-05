---
name: android-debugger-agent
description: Build, test, install, launch, inspect, and debug Native Android apps on an emulator or device with the androidbuildmcp Gradle, ADB, emulator, logcat, screenshot, screen recording, and UIAutomator tools.
---

# Android Debugger Agent

## Overview

Use `androidbuildmcp` for Native Android debugger workflows. Prefer MCP tools over ad hoc shell commands when building, testing, starting an emulator, installing, launching, collecting logs, taking screenshots or recordings, dumping UI hierarchy, or interacting with Android UI. Every tool takes its project path (`cwd`) or `deviceId` explicitly; there are no hidden session defaults.

## Default Workflow

Follow this sequence unless the user asks for a narrower action.

1. Call `android_doctor` once per session when the toolchain state is unknown.
2. Call `detect_project` with the current workspace path.
3. Call `list_devices`. If no device is connected, call `list_avds` and `ensure_emulator` with an AVD the user named or approved. Remember whether `ensure_emulator` returned `owned: true`. The emulator opens a window on the Mac unless `headless` is set.
4. If multiple devices are connected, ask the user for a `deviceId`.
5. Call `build_install_launch` to build the debug APK, install it, and launch the app in one step. If it reports an ambiguous module, applicationId, or APK, pass the missing value or fall back to `assemble_debug`, `find_apk`, `install_apk`, and `launch_app`. Use `run_unit_tests` for JVM tests and `run_gradle` for any other explicit task.
6. Call `wait_for_ui` for an element that proves the screen is ready, with `outputPath` so the hierarchy is saved. Do not use fixed sleeps.
7. Call `screenshot`. Call `capture_logcat` for a bounded log window when launch or behavior looks wrong.
8. Interact with `tap_element` (using the saved hierarchy), `long_press`, `type_text`, `swipe`, or `press_key`.
9. After each interaction, call `wait_for_ui` for the expected next state, then `screenshot`. Use `record_screen` when motion or a transition matters.
10. When the work is done, call `stop_emulator` only for an emulator that `ensure_emulator` started (`owned: true`).
11. Summarize build output, logcat findings, artifact paths, and next action.

To let the user watch inside Codex, use `android-emulator-browser`.

## Safety Rules

- Do not choose a device silently when more than one device is connected.
- Do not start an emulator for an AVD the user did not name or approve, and never stop an emulator the plugin did not start.
- Do not call `clear_app_data` or `uninstall_app` unless the user explicitly asks or approves that destructive action.
- Prefer `tap_element` over raw coordinate `tap`.
- If `wait_for_ui` or `find_ui_element` fails, capture a fresh screenshot and hierarchy before concluding the element is unavailable.
- Treat missing Compose nodes as a possible semantics or accessibility exposure issue.

## Failure Handling

When an MCP tool returns `ok: false`:

1. Read `classification`.
2. Inspect `stdoutTail`, `stderrTail`, and artifact paths.
3. Present one to three grounded hypotheses.
4. Ask before destructive remediation.
5. Re-run the same failing command after changes.

## Compose Automation Note

The plugin supports Compose apps through Android Accessibility and UIAutomator hierarchy when operating outside the app process. `uiautomator dump` emits XML, but XML is only the external hierarchy format. Encourage stable visible text, `contentDescription`, accessibility semantics, and `Modifier.testTag` with `testTagsAsResourceId = true` when external UI automation needs stable handles. Each hierarchy read takes about 2-4 seconds, so `wait_for_ui` checks the screen at most that often.
