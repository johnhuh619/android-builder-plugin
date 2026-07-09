# Host Handoff Guide

Use this when moving Build Android Apps plugin development from one machine to
another, such as from Windows to a MacBook.

## Current State

- Development branch: `phase2-compose-browser-mirror`
- Phase 1 status: implemented and statically verified
- Phase 2 status: implemented, statically verified, and live browser-mirror
  smoke tested on an Android emulator
- Required tracked source: committed to git
- Ignored local output: `node_modules/`, `dist/`, `.serena/`, APKs, logs, traces,
  and local worktrees

The next machine should continue from `phase2-compose-browser-mirror`, not from
`main`, unless this branch has already been merged.

## Upload From Current Machine

Create an empty GitHub repository first, then add it as `origin` and push the
Phase 1 branch:

```powershell
cd C:\Users\Jaewon\plugins\build-android-apps\.worktrees\phase1-debugger-core
git remote add origin https://github.com/<owner>/<repo>.git
git push -u origin phase1-debugger-core
```

If `origin` already exists, verify it before changing it:

```powershell
git remote -v
```

Only push `main` after deciding whether Phase 1 should be merged there. The
handoff-safe branch is `phase1-debugger-core`.

## Prepare The Mac

Install these before continuing development:

- Git
- Node.js 20 or newer
- npm
- Android Studio
- Android SDK Platform-Tools
- Android SDK Command-line Tools
- Android Emulator and at least one AVD, or a physical Android device with USB
  debugging enabled
- JDK 17 or newer, unless the target Android project declares a newer version

Typical Android SDK environment on macOS:

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

Add those exports to the shell profile used by Codex and terminal sessions.

Verify the Android toolchain:

```bash
adb version
adb devices -l
emulator -list-avds
node -v
npm -v
java -version
```

## Clone And Verify On The Mac

Clone the repository and check out the Phase 1 branch:

```bash
git clone https://github.com/<owner>/<repo>.git
cd build-android-apps
git checkout phase1-debugger-core
```

Install and verify the MCP server:

```bash
npm --prefix mcp-server install
npm --prefix mcp-server test
npm --prefix mcp-server run build
```

Validate the plugin manifest from the Mac's Codex skill install path. The exact
path may differ by machine, but the validation script is under the local Codex
`plugin-creator` skill:

```bash
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

If that script path does not exist, validate from the current machine before
pushing and then continue with the MCP server tests on the Mac.

## Live Android Smoke Test

Run this after the Mac can see an emulator or physical device:

1. Open or clone a small Native Android project.
2. Confirm `adb devices -l` lists the intended device.
3. Build this plugin MCP server with `npm --prefix mcp-server run build`.
4. Ask Codex to use Build Android Apps to detect the Android project.
5. Build the debug APK with `assemble_debug`.
6. Install it with `install_apk`.
7. Launch it with `launch_app`.
8. Capture logs with `capture_logcat`.
9. Capture the screen with `screenshot`.
10. Dump the UI with `dump_ui_hierarchy`.
11. Find and tap one visible UI element with `find_ui_element` and `tap_element`.

Record failures in the implementation docs before starting Phase 2.

## Phase 2 Readiness

Before starting Phase 2 on the new machine, confirm:

- `npm --prefix mcp-server test` passes
- `npm --prefix mcp-server run build` passes
- Android SDK commands are available in Codex sessions
- At least one emulator or physical device is reachable through ADB
- The Phase 1 live smoke test has either passed or has a written failure note

## Phase 2 Continuation

When continuing Phase 2 on a Mac, work from a dedicated branch:

```bash
cd ~/plugins/build-android-apps
git fetch origin
git checkout phase1-debugger-core
git pull --ff-only
git checkout -b phase2-compose-browser-mirror
```

For the first Phase 2 mirror implementation, Android SDK platform-tools are required. `scrcpy` is useful for comparison, but the planned browser mirror uses ADB screencap frames served by the MCP server so it can work without an unmanaged native mirror window.

## Phase 2 Live Smoke Notes

- Date: 2026-07-09
- Host: macOS, Codex desktop shell
- Device: `emulator-5554`, `sdk_gphone64_arm64`, Android 16 / API 36
- AVD: `phase2_api36`
- Sample app: Android Settings (`com.android.settings/.Settings`) used as a
  safe visible target because this plugin repository is not an Android Gradle
  app project
- Browser mirror URL returned: `http://127.0.0.1:55879/`
- Browser frame visible: yes, `/frame.png` returned a valid PNG frame
- Click forwarding verified: yes, browser center click mapped to device point
  `(540, 1200)`
- Screenshot artifact: `.superpowers/artifacts/2026-07-09T11-27-41-497Z-phase2-live-screenshot.png`
- UI hierarchy artifact: `.superpowers/artifacts/2026-07-09T11-27-41-497Z-phase2-live-hierarchy.xml`
- Static verification: `npm --prefix mcp-server test` passed with 10 files and
  86 tests; `npm --prefix mcp-server run build` exited 0; plugin validation
  passed; `git diff --check` exited 0.
- Notes: Live browser mirror smoke started a managed mirror session, fetched
  the mirror HTML, fetched a valid PNG frame, forwarded a tap through `/tap`,
  captured screenshot and UIAutomator hierarchy artifacts, captured bounded
  logcat with no crash summary, then stopped the mirror session.
