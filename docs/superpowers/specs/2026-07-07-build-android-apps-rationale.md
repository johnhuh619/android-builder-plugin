# Build Android Apps Plugin Rationale

Date: 2026-07-07
Status: Approved companion rationale for Phase 1 implementation
Audience: Human developers

## 1. Background

The goal is to create a Codex plugin similar in ambition to `build-ios-apps`, but for Android. The iOS plugin combines skills, MCP-backed simulator workflows, SwiftUI guidance, performance workflows, leak investigation, and debugging support. Android needs the same broad shape, but the underlying tools are different: Gradle, Android SDK, ADB, emulator, logcat, UIAutomator, Jetpack Compose, Perfetto, Macrobenchmark, LeakCanary, and bundletool.

The important design constraint is that this should not become only a pile of documentation. A plugin named `build-android-apps` should be able to actually build, install, launch, inspect, and interact with Android apps. That is why Phase 1 includes a real MCP server.

At the same time, a full Android equivalent of the iOS plugin is too large to build responsibly in one pass. The design therefore keeps the full destination in view while dividing delivery into phases.

## 2. Main Story

The first useful version should let a user say things like:

- "Build this Android app and run it."
- "Install the APK on the emulator."
- "The app crashes on launch. Check logcat."
- "Tap the login button and show me what happens."
- "Capture the screen and inspect the UI."

For those workflows, the plugin needs more than guidance. It needs a tool layer that can call Gradle and ADB safely. The MCP server is that layer. The skills then teach Codex when to call each tool and how to interpret the results.

This split is intentional:

- The MCP server handles command execution, parsing, timeouts, artifacts, and structured errors.
- The skills handle workflow, judgment, sequencing, and user-facing behavior.

That boundary keeps the plugin easier to test. Parsers and command wrappers can be tested in Node. Agent behavior can be specified in skill documents.

## 3. Why Cross-platform From The Start

Android development is common on Windows, macOS, and Linux. The current local machine is Windows, but a plugin that hard-codes Windows assumptions would be difficult to share later. The plugin therefore starts with cross-platform rules:

- Prefer Gradle wrapper scripts when available.
- Detect executable names per platform.
- Avoid shell-string command construction.
- Use `spawn(file, args)` style execution.
- Keep paths explicit and normalized.
- Avoid hard-coded user home paths in plugin code.

This makes the first version slightly more careful, but prevents a painful rewrite when the plugin moves from a personal plugin to a standalone repository.

## 4. Why Native Android First

Android app development spans Native Android, Kotlin Multiplatform, React Native, Flutter, Unity, and other stacks. Supporting all of them equally from the beginning would blur the plugin's behavior.

Native Android is the right first target because it is the common base for Gradle, Android SDK, ADB, emulator, logcat, APK install, and UIAutomator workflows. It also covers the modern Jetpack Compose path directly. React Native and Flutter can still be detected later, but their build systems and debugging flows should not define Phase 1.

The first-class Phase 1 target is therefore:

- Kotlin or Java Android Gradle projects.
- Jetpack Compose and XML Views where present.
- Standard APK build/install/launch/debug flows.

## 5. Why Phase 1 Includes MCP

A skill-only plugin would be quick to create, but it would mostly tell Codex what commands to run. That is useful, but not enough for a plugin whose identity is "build Android apps." The iOS plugin gets much of its power from XcodeBuildMCP-backed workflows. Android needs an equivalent tool layer.

Adding MCP in Phase 1 creates several benefits:

- Reusable command wrappers.
- Structured success and failure results.
- Testable parsers for Gradle, ADB, logcat, and UI hierarchy output.
- Better safety around destructive operations.
- Cleaner skill documents because they can call tools instead of repeating shell details.

The tradeoff is implementation effort. The design accepts that tradeoff because the first release should feel like a real developer tool, not just a checklist.

## 6. Why Node/TypeScript

The Android ecosystem itself is Kotlin/JVM-heavy, but the MCP server is primarily a command wrapper and parser. It needs to launch Gradle and ADB, parse text and XML output, enforce timeouts, and expose MCP tools.

Node/TypeScript fits that job well:

- It is easy to run through `npx`.
- It matches the plugin-local `.mcp.json` style used by similar Codex plugins.
- It is lighter to install than a custom JVM tool.
- It has mature process, path, XML parsing, and test libraries.
- It is familiar for MCP server packaging.

Kotlin/JVM would feel Android-native, but it would make distribution and startup heavier. Python would be good for scripting and parsing, but `npx`-style plugin ergonomics are stronger for this use case.

## 7. Why A Personal Plugin First

The plugin starts under:

```text
C:\Users\Jaewon\plugins\build-android-apps
```

This makes iteration fast in the current Codex environment. However, the internal layout is intentionally repo-friendly. The plugin root should look like something that could be moved to GitHub later without restructuring:

- Manifest at `.codex-plugin/plugin.json`.
- MCP config at `.mcp.json`.
- Skills under `skills/`.
- Server under `mcp-server/`.
- Documentation under `docs/`.
- No absolute local paths in source files.

Moving to a standalone repo later should mainly involve creating the repo, moving the directory, adjusting marketplace metadata, and changing MCP packaging if published to npm.

## 8. Why UIAutomator XML Still Matters With Compose

This was the most important clarification during design.

Modern Native Android UI is often built with Jetpack Compose. Compose has its own semantics tree, and Compose UI tests can query that tree directly through Compose testing APIs. At first glance, parsing XML can sound like supporting old XML layouts instead of modern Compose.

That is not what the design means.

The MCP server is outside the app process. It controls a built and installed app through `adb`, like a black-box debugger. From outside the app, the common Android automation surface is UIAutomator and the Accessibility hierarchy. The command `uiautomator dump` exports that hierarchy in XML format. The plugin parses XML because that is the interchange format emitted by the external automation tool.

So the layers are:

```text
Compose app code
  -> Compose semantics and accessibility exposure
  -> Android Accessibility/UIAutomator hierarchy
  -> uiautomator dump XML
  -> MCP XML parser
  -> find_ui_element / tap_element
```

Compose remains a first-class UI target. The plugin should encourage Compose code to expose stable semantics:

- visible text when appropriate
- `contentDescription`
- accessibility semantics
- `Modifier.testTag`
- `testTagsAsResourceId = true` when external UIAutomator access to test tags is useful

Compose instrumentation test APIs are still valuable, but they require a test harness inside the app's test environment. That is a different level of integration and belongs in Phase 2 or later.

## 9. Why Explicit Inputs Are Required

Android projects often contain ambiguity:

- Multiple Gradle modules.
- Multiple product flavors.
- Different `applicationId` values per variant.
- Multiple connected devices.
- Debug and release APKs in different paths.
- Apps already installed with conflicting signatures.

The MCP server can infer reasonable defaults, but every important tool should also accept explicit inputs such as `cwd`, `module`, `variant`, `deviceId`, and `packageName`.

This prevents hidden state from causing surprising behavior. If the agent needs to reproduce a failure, explicit inputs make the sequence repeatable.

## 10. Why Destructive Actions Are Separate

Some Android fixes are destructive:

- Clearing app data.
- Uninstalling an app.
- Reinstalling after signature mismatch.
- Resetting emulator state.

These can erase local test data or change the debugging condition. The design therefore forbids automatic destructive fallback. The plugin may suggest `clear_app_data` or `uninstall_app`, but the actual operation must be a named tool call and should only happen when the user has approved it or explicitly requested it.

This also makes agent behavior easier to audit. If app data was cleared, there should be a clear tool invocation explaining when and why it happened.

## 11. Error Handling Philosophy

Gradle and ADB failures are often noisy. A raw stderr dump is rarely the best user experience. The MCP server should classify common failures and return structured next actions.

For example, an install failure might be:

- conflicting signature
- insufficient storage
- device offline
- incompatible SDK
- APK path wrong

Classifying these cases helps the skill avoid guessing. The skill can explain the likely cause, show the relevant output tail, and ask before destructive remediation.

## 12. Document Strategy

Two documents are maintained because agents and humans need different shapes of information.

The AI-oriented design document is checklist-like. It defines tool names, acceptance criteria, failure classes, and workflows. This reduces ambiguity during implementation.

This rationale document is narrative. It explains why decisions were made and records the tradeoffs. Its job is to reduce human cognitive load when returning to the project later.

Both documents must be updated when a design decision changes. The design document should stay operational and concise. This rationale should preserve the story behind the decision.

## 13. Risks

### Android SDK availability

The plugin cannot assume Android SDK, emulator, or platform-tools are installed. Phase 1 should detect missing tools and return clear setup-oriented errors.

### Device ambiguity

Multiple devices are common. The plugin must not pick one silently.

### Gradle variant complexity

Real Android projects often use flavors and custom variants. Phase 1 should handle simple debug builds first and expose `module` and `variant` inputs for explicit control.

### Compose hierarchy gaps

Some Compose nodes may not appear in the external hierarchy if semantics are merged, hidden, or insufficiently exposed. The plugin should report this as an automation/accessibility visibility issue rather than pretending the element does not exist in the app.

### Long-running output

Gradle and logcat can produce large output or hang. Timeouts, output truncation, and artifact files are required.

### Cross-platform process behavior

Windows process handling, Gradle wrapper names, and path separators differ from macOS/Linux. Unit tests should cover path and executable resolution.

## 14. Decision Log

### 2026-07-07: Full destination, phased delivery

The plugin should eventually cover debugger, Compose UI, performance, memory, release, and emulator browser workflows. It will not try to deliver all of that in Phase 1.

### 2026-07-07: Cross-platform support

The plugin should work on Windows, macOS, and Linux. This prevents local Windows assumptions from becoming design debt.

### 2026-07-07: Native Android first

Native Android is the first-class target. KMP, React Native, and Flutter may be detected later but do not define the initial workflow.

### 2026-07-07: MCP-first Phase 1

Phase 1 includes a real Node/TypeScript MCP server for Gradle, ADB, logcat, and UIAutomator workflows.

### 2026-07-07: UIAutomator hierarchy for external automation

The plugin uses UIAutomator/Accessibility hierarchy for black-box UI automation. XML parsing refers to the output format of `uiautomator dump`, not to the app's UI implementation technology.

### 2026-07-07: Two documentation tracks

Maintain both an AI checklist design and a human rationale document. Update both when design decisions change.

## 15. Why Phase 2 Starts With ADB Screenshot Mirroring

The browser mirror needs to be visible inside Codex and managed by the plugin. `scrcpy` is excellent for high-quality local mirroring, but its default behavior opens a native window outside the browser. WebRTC can provide a richer browser stream, but it adds signaling, encoding, and more moving parts than Phase 2 needs.

The first Phase 2 implementation therefore uses ADB `exec-out screencap -p` frames served by a small HTTP server inside the MCP process. The browser polls `/frame.png`, and click events are mapped back to device coordinates through ADB input taps.

This is a deliberate first step:

- It uses Android SDK platform-tools already required by Phase 1.
- It keeps all long-running state inside explicit MCP sessions.
- It gives Codex a browser URL it can open and inspect.
- It supports visual debugging and simple click interaction.
- It keeps a clear provider boundary so a higher-FPS provider can replace only the frame source later.

The tradeoff is frame rate. This mirror is for inspection and app-flow debugging, not animation profiling or game capture.
