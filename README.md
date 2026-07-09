# Build Android Apps Plugin

Build Android Apps is a personal Codex plugin for Native Android development.

Phase 1 focuses on debugger workflows:

- detect Android Gradle projects
- run Gradle tasks
- build debug APKs
- list Android devices
- install and launch apps
- capture logcat
- capture screenshots
- inspect UIAutomator hierarchy
- tap, type, swipe, and press key events through ADB

## Development

Install and build the MCP server:

```powershell
npm --prefix mcp-server install
npm --prefix mcp-server run build
npm --prefix mcp-server test
```

Validate the plugin:

```powershell
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps
```

Phase 1 requires Android SDK platform-tools for live device workflows.

## Host Handoff

Use the host handoff guide when moving this plugin work to another machine,
including a MacBook:

- [Host handoff guide](docs/handoff/2026-07-09-host-handoff.md)
- [Phase 2 implementation plan](docs/superpowers/plans/2026-07-09-build-android-apps-phase2.md)

## Phase 1 Verification

Run static verification:

```powershell
npm --prefix mcp-server install
npm --prefix mcp-server test
npm --prefix mcp-server run build
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps\.worktrees\phase1-debugger-core
```

Run a live Android smoke test only when Android SDK and a device or emulator are available:

1. Open a Native Android project.
2. Build this MCP server with `npm --prefix mcp-server run build`.
3. Ask Codex to use Build Android Apps to detect the project.
4. Confirm `list_devices` returns the intended `deviceId`.
5. Build with `assemble_debug`.
6. Install with `install_apk`.
7. Launch with `launch_app`.
8. Capture `capture_logcat`, `screenshot`, and `dump_ui_hierarchy`.
9. Find and tap one visible UI element with `find_ui_element` and `tap_element`.

## Phase 2 Verification

Run static verification:

```bash
npm --prefix mcp-server test
npm --prefix mcp-server run build
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Run a live browser mirror smoke test when Android SDK and a device or emulator are available:

1. Confirm `adb devices -l` lists the target device.
2. Launch a debuggable Android app.
3. Start `start_browser_mirror` with a unique `sessionId`.
4. Open the returned local URL.
5. Confirm the browser shows the Android screen.
6. Click one visible safe UI target in the browser.
7. Capture `screenshot` and `dump_ui_hierarchy` for durable evidence.
8. Stop the session with `stop_browser_mirror`.
