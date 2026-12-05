---
name: android-emulator-browser
description: Show a live Android emulator or device screen beside the chat in the Codex in-app browser, with click forwarding, using androidbuildmcp browser mirror sessions. Use when the user wants to watch or poke at the running app inside Codex.
---

# Android Emulator Browser

Use this skill when the user wants to watch or interact with an Android emulator or device inside Codex instead of a separate emulator window.

## Workflow

1. Get the app running with `android-debugger-agent` (for example `build_install_launch`).
2. Call `list_devices`. If more than one device is connected, ask the user for the `deviceId`.
3. Call `start_browser_mirror` with a new `sessionId`, the `deviceId`, and optionally `frameIntervalMs`.
4. Open the returned `url` in the Codex in-app browser and confirm a device frame is visible. A loaded page without a frame is not a working mirror; check `get_browser_mirror_status` and take a `screenshot`.
5. Let the user watch and click in the mirror. Clicks are forwarded to the device as taps.
6. Use `screenshot`, `dump_ui_hierarchy`, and `wait_for_ui` when you need saved evidence or repeatable automation. Mirror frames are not evidence.
7. Call `stop_browser_mirror` when the user is done, before switching devices, and before ending the task.

## Rules

- Use one `sessionId` per mirror and stop every mirror you start.
- Do not choose a device silently when several are connected.
- Prefer `tap_element` over mirror clicks for steps you need to repeat.

## Limits

The mirror serves `adb screencap` frames from a local HTTP server. It refreshes frames on an interval rather than streaming video, so it suits inspection and simple clicks, not animation review. Use `record_screen` to capture motion. If clicks land in the wrong place, the device was probably rotated after the mirror started; stop and restart the mirror.
