# Build Android Apps Phase 2 Design

Status: Ready for user review
Date: 2026-07-09

## Goal

Phase 2 turns the Phase 1 debugger core into a more useful visual Android workflow.
It adds two surfaces:

- Actionable Jetpack Compose UI guidance.
- A browser-visible Android mirror managed by the MCP server.

The phase keeps the existing Gradle, ADB, logcat, screenshot, and UIAutomator
tools intact. It adds browser mirroring without introducing an unmanaged native
window or a heavy streaming stack.

## Scope

In scope:

- Expand `android-compose-ui-patterns` from a scaffold into practical Compose
  guidance for state, navigation, effects, theming, lists, forms, previews,
  accessibility, and automation semantics.
- Expand `android-emulator-browser` from a scaffold into a workflow skill for
  starting, inspecting, and stopping managed browser mirror sessions.
- Add MCP-side display parsing and coordinate mapping.
- Add binary ADB screencap capture.
- Add an MCP-owned local HTTP mirror session with frame serving and click
  forwarding.
- Register explicit `start_browser_mirror`, `get_browser_mirror_status`, and
  `stop_browser_mirror` tools.
- Document static and live verification.

Out of scope:

- Perfetto, Macrobenchmark, Baseline Profile, or jank profiling workflows.
- LeakCanary heap analysis.
- Release signing automation.
- React Native, Flutter, and Kotlin Multiplatform support.
- npm publishing or plugin distribution packaging.
- High-FPS video streaming.

## Approaches Considered

### Recommended: ADB screencap frames served by the MCP server

The MCP server runs a small local HTTP server per mirror session. The browser
loads an HTML page, polls `/frame.png`, and posts click coordinates to `/tap`.
The server captures frames with `adb exec-out screencap -p`, maps browser
coordinates to device pixels, and forwards taps through `adb shell input tap`.

This is the recommended Phase 2 approach because it uses platform-tools already
required by Phase 1, stays visible inside a browser, and keeps all long-running
state under explicit MCP session management.

### Alternative: Wrap `scrcpy`

`scrcpy` gives better frame rate and interaction quality, but its default output
is a native window outside the browser. Making it browser-visible would require
additional capture or streaming glue, which is too much machinery for this
phase.

### Alternative: Build a WebRTC mirror

WebRTC could support smoother browser streaming, but it introduces signaling,
encoding, session negotiation, and more runtime failure modes. It is a better
candidate for a later provider behind the same mirror contract.

## Architecture

Phase 2 preserves the Phase 1 MCP shape: small Android helper modules, thin tool
handlers, and tool registration in `src/index.ts`.

New modules:

- `src/android/display.ts` parses `adb shell wm size` output and maps browser
  click coordinates to device pixels.
- `src/android/screencap.ts` captures PNG bytes from `adb exec-out screencap -p`.
- `src/mirror/browserMirror.ts` owns HTTP server lifecycle, routes, frame
  serving, tap handling, session status, and shutdown.

The tool handlers stay thin. They translate MCP input into calls to the mirror
module and return JSON text through the existing result helpers.

## MCP Tool Contract

Phase 2 adds three tools:

- `start_browser_mirror`: starts one named mirror session for a specific
  `deviceId`, returning a local browser URL.
- `get_browser_mirror_status`: returns session metadata for a named session.
- `stop_browser_mirror`: closes the HTTP server and removes the session.

Each mirror requires an explicit `sessionId`. Duplicate session IDs fail. Unknown
session IDs fail for status and stop. The default host is `127.0.0.1`; default
port is `0` so the OS can choose an available port.

## Data Flow

Frame flow:

1. User starts a mirror session with `start_browser_mirror`.
2. MCP creates a local HTTP server and returns its URL.
3. Browser loads the generated HTML page.
4. Browser polls `/frame.png`.
5. Server captures a PNG frame through ADB and returns it as `image/png`.

Tap flow:

1. User clicks the browser image.
2. Browser posts the click position and rendered image bounds to `/tap`.
3. Server reads `adb shell wm size`.
4. Server maps browser coordinates to device coordinates.
5. Server sends `adb shell input tap x y`.
6. Browser refreshes the frame.

## Compose Guidance

The Compose skill should guide agents to read local patterns first, preserve the
project's Material and theme choices, keep state ownership explicit, and expose
automation-friendly semantics. It should recommend visible text,
`contentDescription`, and `Modifier.testTag` where useful. When external
UIAutomator access needs test tags, it should call out
`testTagsAsResourceId = true` at an appropriate root.

Runtime verification should use the Phase 1 debugger tools plus the new browser
mirror when visual iteration matters.

## Error Handling

Expected failures return structured JSON through existing `ok` and `fail`
helpers. Phase 2 should handle:

- Duplicate mirror sessions.
- Unknown mirror sessions.
- HTTP server bind errors.
- ADB screencap failures.
- ADB display-size parsing failures.
- Invalid browser tap payloads.
- Tap forwarding failures.

Browser routes return JSON failures for non-frame errors. The frame route returns
PNG bytes on success and JSON failure on error.

## Testing

Static tests cover the new units without requiring a real Android device:

- Display parser and coordinate mapping tests.
- Screencap command construction and binary process behavior using fake spawns.
- Browser mirror session lifecycle, duplicate session rejection, status, and
  stop behavior.
- MCP server registration smoke coverage for the Phase 2 tools.

Build verification:

- `npm --prefix mcp-server test`
- `npm --prefix mcp-server run build`
- plugin validation through the plugin creator validator

Live verification requires Android SDK platform-tools and a connected emulator
or physical device. The live smoke test should start a mirror, open the returned
URL, confirm frames are visible, verify one safe click, capture screenshot and
UI hierarchy artifacts, and stop the mirror.

## Acceptance Criteria

Phase 2 is complete when:

- Compose and emulator-browser skills contain actionable Phase 2 workflows.
- All new MCP modules are covered by focused tests.
- The MCP server registers `start_browser_mirror`,
  `get_browser_mirror_status`, and `stop_browser_mirror`.
- Static tests and TypeScript build pass.
- Plugin validation passes.
- README and handoff docs explain Phase 2 verification.
- The design and rationale docs record why ADB screenshot mirroring is the first
  provider.
- Live smoke results are recorded, or the absence of a device is reported
  clearly with static verification evidence.
