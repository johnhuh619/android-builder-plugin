# Build Android Apps Plugin

Build Android Apps is a personal Codex plugin for native Android development. It lets Codex check the Android toolchain, create or enter a Jetpack Compose project, build and test it with Gradle, run it on an emulator or device, and verify the result with logcat, screenshots, UI hierarchy dumps, and input actions. It also guides evidence-backed ports of SwiftUI screens to Compose, one vertical slice at a time.

Version 0.3.0 has 31 MCP tools and five skills. It covers the same check-the-running-app loop as Build iOS Apps: one-call build and launch, waiting for screen state, screen recording, long press, and a device mirror inside the Codex in-app browser. Performance benchmarking, memory analysis, session defaults, emulator wiping, a debugger, and the Liquid Glass, view refactor, and release guides are intentionally left out.

## MCP Tools

Every tool takes its project path (`cwd`) or `deviceId` explicitly.

| Area | Tools |
| --- | --- |
| Environment | `android_doctor` |
| Project | `scaffold_compose_app`, `detect_project` |
| Gradle | `build_install_launch`, `assemble_debug`, `run_unit_tests`, `run_gradle`, `find_apk` |
| Devices | `list_devices`, `list_avds`, `ensure_emulator`, `stop_emulator` |
| App | `install_apk`, `launch_app`, `clear_app_data`, `uninstall_app` |
| Logs | `capture_logcat` |
| UI | `screenshot`, `record_screen`, `dump_ui_hierarchy`, `find_ui_element`, `wait_for_ui`, `tap`, `tap_element`, `long_press`, `type_text`, `swipe`, `press_key` |
| Mirror | `start_browser_mirror`, `get_browser_mirror_status`, `stop_browser_mirror` |

`ensure_emulator` reuses a ready emulator for the requested AVD or starts one (in a Mac window unless `headless`) and reports `owned: true`; `stop_emulator` only stops emulators the plugin started. `build_install_launch` refuses to guess when the module, applicationId, or APK is ambiguous. `wait_for_ui` polls fresh hierarchies until an element is visible or gone, replacing fixed sleeps. `run_gradle` covers any other Gradle task, such as `connectedDebugAndroidTest`.

## Skills

- [Android debugger agent](skills/android-debugger-agent/SKILL.md): build, test, install, launch, wait, log, screenshot, record, inspect, and interact.
- [Android emulator browser](skills/android-emulator-browser/SKILL.md): show the device beside the chat in the Codex in-app browser with click forwarding.
- [Android project scaffolding](skills/android-project-scaffolding/SKILL.md): enter an existing project or create a locked Compose project in a safe destination.
- [Android Compose UI patterns](skills/android-compose-ui-patterns/SKILL.md): layout, state, navigation, input, motion, accessibility, optional Media3, and runtime verification.
- [iOS to Android port](skills/ios-to-android-port/SKILL.md): port one source-backed SwiftUI slice with initial and interacted Android evidence.

## Quick Start

New app:

```text
Use Build Android Apps to scaffold a native Compose app at <destination>, build it, run it on my <AVD> emulator, and capture a screenshot and UI hierarchy.
```

Existing app:

```text
Use Build Android Apps to build this project, install it on the connected device, launch it, and check logcat for crashes.
```

SwiftUI port:

```text
Use Build Android Apps to port one evidence-backed SwiftUI vertical slice to native Compose. Use Build iOS Apps for source capture when available; otherwise use my supplied screenshots and state notes.
```

See [Build iOS Apps cooperation](docs/porting/build-ios-apps-cooperation.md) and the [representative porting acceptance run](docs/porting/lean-porting-acceptance.md).

## Development

```bash
npm --prefix mcp-server install
npm --prefix mcp-server test
npm --prefix mcp-server run build
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Live workflows require the Android SDK and an explicitly selected device or AVD.
