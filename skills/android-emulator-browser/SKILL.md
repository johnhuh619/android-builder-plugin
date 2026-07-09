---
name: android-emulator-browser
description: Mirror Android emulator or device UI into a browser-visible workflow with managed androidbuildmcp browser mirror sessions.
---

# Android Emulator Browser

Use this skill when the user wants to see or interact with an Android emulator or physical device through a browser-visible workflow.

## Default Workflow

1. Use `android-debugger-agent` to confirm the Android project builds and the target app launches.
2. Call `list_devices`.
3. If more than one device is connected, ask the user for the intended `deviceId`.
4. Call `start_browser_mirror` with an explicit `sessionId`, `deviceId`, and optional `frameIntervalMs`.
5. Open or provide the returned local `url`.
6. Use the browser mirror for visual inspection and click forwarding.
7. Use `screenshot` and `dump_ui_hierarchy` when a durable artifact or UIAutomator evidence is needed.
8. Call `stop_browser_mirror` when the visual debugging session is finished.

## Safety Rules

- Do not start an untracked mirror process.
- Use one explicit `sessionId` per mirror.
- Do not silently choose a device when multiple devices are connected.
- Stop mirror sessions before ending the task or switching devices.
- Prefer UIAutomator `tap_element` for repeatable automation; use mirror clicks for exploratory visual debugging.

## Mirror Characteristics

The Phase 2 mirror serves ADB screencap frames through a local HTTP server. This favors portability and browser visibility over high frame rate video. It is suitable for inspection, simple interaction, and screenshot-based QA. It is not a replacement for high-FPS game or animation profiling.

## Troubleshooting

- If the browser page is blank, call `get_browser_mirror_status`, then capture `screenshot`.
- If clicks land in the wrong place, check device rotation and display size with `get_device_info`.
- If frames update slowly, increase `frameIntervalMs` only after confirming ADB is responsive.
- If a Compose element is visible but cannot be found by `find_ui_element`, inspect Compose semantics and accessibility exposure.
