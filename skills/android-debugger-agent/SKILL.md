---
name: android-debugger-agent
description: Build, install, launch, inspect, and debug Native Android apps with the androidbuildmcp Gradle, ADB, logcat, screenshot, and UIAutomator tools.
---

# Android Debugger Agent

## Overview

Use `androidbuildmcp` for Native Android debugger workflows. Prefer MCP tools over ad hoc shell commands when building, installing, launching, collecting logs, taking screenshots, dumping UI hierarchy, or interacting with Android UI.

## Default Workflow

Follow this sequence unless the user asks for a narrower action.

1. Call `detect_project` with the current workspace path.
2. Call `list_devices`.
3. If multiple devices are connected, ask the user for a `deviceId`.
4. Call `assemble_debug` unless the user requested a different Gradle task.
5. Call `find_apk`.
6. Call `install_apk`.
7. Call `launch_app`.
8. Call `capture_logcat` for a bounded log window.
9. Call `screenshot`.
10. Call `dump_ui_hierarchy`.
11. Use `find_ui_element` and `tap_element` for UI interaction.
12. Summarize build output, logcat findings, screenshot path, hierarchy path, and next action.

## Safety Rules

- Do not choose a device silently when more than one device is connected.
- Do not call `clear_app_data` or `uninstall_app` unless the user explicitly asks or approves that destructive action.
- Prefer `tap_element` over raw coordinate `tap`.
- If `find_ui_element` fails, capture a fresh screenshot and hierarchy before concluding the element is unavailable.
- Treat missing Compose nodes as a possible semantics or accessibility exposure issue.

## Failure Handling

When an MCP tool returns `ok: false`:

1. Read `classification`.
2. Inspect `stdoutTail`, `stderrTail`, and artifact paths.
3. Present one to three grounded hypotheses.
4. Ask before destructive remediation.
5. Re-run the same failing command after changes.

## Compose Automation Note

The plugin supports Compose apps through Android Accessibility and UIAutomator hierarchy when operating outside the app process. `uiautomator dump` emits XML, but XML is only the external hierarchy format. Encourage stable visible text, `contentDescription`, accessibility semantics, and `Modifier.testTag` with `testTagsAsResourceId = true` when external UI automation needs stable handles.
