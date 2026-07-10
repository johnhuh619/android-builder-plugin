# Build Android Apps Phase 2.5 Porting Ready Design

Status: Approved for implementation
Date: 2026-07-10

## Goal

Phase 2.5 turns the existing Android debugger and browser-mirror foundation into
an autonomous porting workflow for translating a native iOS SwiftUI app into a
native Android Jetpack Compose app.

The target is visual and experiential parity, not shared runtime code:

- App-owned layout, color, typography, content, motion, and navigation should
  match the iOS source as closely as the platforms allow.
- Android implementation details should remain native: Compose, Android
  lifecycle and state APIs, Android back behavior, system insets, accessibility,
  authentication surfaces, and media APIs.
- The same backend response should produce equivalent user-visible state on both
  platforms, but backend integration is not a Phase 2.5 deliverable.
- Liquid Glass should be reproduced only where the iOS source uses it. The
  plugin must not add glass styling to a source design that does not use it.

The first intended consumer is the SwiftUI application at `frontend2/IOS`, but
this phase improves the plugin generically. It does not modify or create
`frontend2/AND`.

## Current Baseline

The existing plugin already provides a useful foundation:

- Android Gradle project detection and explicit Gradle task execution.
- Debug APK discovery, installation, launch, data clearing, and uninstall.
- Connected-device discovery and basic device information.
- Bounded and streaming logcat capture.
- PNG screenshots and UIAutomator hierarchy artifacts.
- Raw and hierarchy-assisted input actions.
- Unit and instrumentation test task entry points.
- Managed browser mirror sessions backed by ADB screencap frames.
- Initial Compose state, navigation, semantics, and verification guidance.

These primitives can debug an existing app on an already-running device. They
do not close the full porting loop from an empty Android target to repeatable
cross-platform visual proof.

## Approaches Considered

### Recommended: Focused Porting Ready extension

Add the skills, templates, MCP tools, and proof workflows required to scaffold a
Compose app, inspect a reference iOS app, iterate on Android, and compare visual
evidence. Keep full performance, memory, debugger, and Play release automation
for later phases.

This is the recommended approach because it directly enables the intended
`frontend2` port without delaying that work behind unrelated parity items.

### Alternative: Complete Build iOS Apps parity first

Implement Android equivalents for every iOS plugin surface, including runtime
debugger attachment, full performance profiling, heap analysis, system actions,
and release automation before starting the port.

This offers a broader finished plugin but delays the first useful porting run
and includes capabilities the current source app does not need.

### Alternative: Skills-only guidance

Add SwiftUI-to-Compose and Liquid Glass documentation while relying on shell
commands and the existing MCP primitives for project creation, emulator control,
and visual comparison.

This is faster to author but leaves the workflow manual and cannot produce a
repeatable, evidence-backed parity result. It does not satisfy the goal.

## Architecture

Phase 2.5 uses a cooperative source-and-target architecture.

### Source side

When Build iOS Apps is installed, its XcodeBuildMCP and simulator-browser
workflows provide the reference-side evidence:

- Build and launch the source iOS app.
- Drive it to named UI states.
- Capture screenshots and runtime UI snapshots.
- Identify Liquid Glass components, transitions, and fallbacks.

The Android plugin must not duplicate Xcode project or Simulator management.
When Build iOS Apps is unavailable, the workflow accepts source code plus
user-provided reference screenshots and state notes.

### Orchestration layer

A new `ios-to-android-port` skill coordinates the port without sharing runtime
code between platforms. It produces and consumes portable artifacts:

- Screen and state inventory.
- Navigation and interaction map.
- Design-token and asset map.
- Platform-substitution decisions.
- Reference capture manifest.
- Per-screen implementation and verification checklist.
- Visual comparison artifacts and results.

### Android target side

Android-specific skills guide project creation and implementation. MCP tools own
repeatable environment, emulator, build/run, UI automation, and evidence capture
operations.

The target remains a conventional native Android project. The plugin does not
introduce a cross-platform runtime, WebView shell, or Kotlin Multiplatform
requirement.

## Skill Surface

### `ios-to-android-port`

This is the entry point for a porting request. It should:

1. Inventory reachable source screens, modal states, navigation transitions,
   gestures, animations, assets, and system integrations.
2. Separate app-owned appearance from platform-owned behavior.
3. Record target viewport, locale, theme, font scale, and reference state IDs.
4. Map SwiftUI state and effects to Compose ownership and lifecycle patterns.
5. Route focused work to the Android project, Compose, Liquid Glass, media, and
   visual-parity skills.
6. Port one vertical slice at a time and require build/runtime proof before the
   next slice.
7. Keep an explicit list of intentional platform differences.

The skill should use Build iOS Apps when available, but its fallback path must
work from source files and supplied screenshots.

### `android-project-scaffolding`

This skill should define how to create a maintainable native Compose target from
an empty directory. It should cover:

- Gradle wrapper and version catalog.
- Application module, namespace, application ID, min SDK, and target SDK.
- Compose, Navigation, lifecycle, testing, and Media3 foundations.
- Resource, package, build-type, and configuration layout.
- Secret and local configuration boundaries.
- Deterministic fixture and screenshot-test build configuration.

The scaffold must centralize dependency versions and make all generated choices
visible in the tool result. It must not embed credentials or machine-specific SDK
paths.

### Expanded `android-compose-ui-patterns`

The existing skill should become a reference-backed Compose counterpart to the
iOS UI-pattern skill. Required topics include:

- App shell and root dependency wiring.
- Navigation Compose, per-tab history, deep links, and Android back behavior.
- Immutable screen state, `StateFlow`, lifecycle-aware collection, and event
  handling.
- Coroutine cancellation, keyed effects, loading, empty, content, and error
  states.
- Lists, pagers, forms, sheets, focus, keyboard, system bars, and insets.
- Gestures, transitions, shared elements, and stable animation state.
- Adaptive layouts without changing the source product's visual identity.
- Accessibility semantics, test tags, touch targets, contrast, and font scale.
- Deterministic previews and fixture-driven screen states.
- Media-hosting composables and lifecycle handoff boundaries.

The skill should use a component index and focused reference files instead of a
single oversized `SKILL.md`.

### `android-compose-view-refactor`

This skill should translate large SwiftUI or Compose screens into stable Android
units without changing behavior. It should guide:

- Screen-state and event contracts.
- State-holder ownership and `SavedStateHandle` decisions.
- Extraction of reusable composables.
- Isolation of platform adapters, repositories, and media controllers.
- Stable list identity and recomposition boundaries.
- Previewability and testability of extracted components.

### `android-liquid-glass-porting`

This skill should activate only when the source uses Liquid Glass or the user
explicitly requests it. It should detect and map:

- `glassEffect` surfaces.
- `GlassEffectContainer` grouping and merge distance.
- Interactive and prominent glass controls.
- `glassEffectID`, unions, and morphing transitions.
- Earlier-iOS fallback surfaces that reveal the intended non-glass hierarchy.

The Android implementation should expose a stable app-level API such as
`GlassSurface`, `GlassGroup`, and `GlassButton`, while selecting a rendering tier
internally:

1. Android 13 and newer: AGSL runtime shaders for refraction, highlights, tint,
   and content-responsive effects where the device supports them.
2. Android 12 and newer: Compose or platform `RenderEffect` blur plus tint,
   border, highlight, and pressed-state treatment.
3. Unsupported, disabled, power-constrained, or older environments: a static,
   legible tonal-material fallback preserving hierarchy, shape, spacing, and
   interaction.

The skill must include these guardrails:

- Do not copy Apple frameworks, SF Symbols, fonts, or design-resource assets.
- Recreate the visual behavior with Android code and appropriately licensed
  icons and assets.
- Group effects to reduce offscreen rendering and overdraw.
- Do not place independent backdrop blur on every scrolling item.
- Preserve contrast, touch semantics, and reduced-motion behavior.
- Record the active rendering tier in verification output.
- Require visual checks over representative bright, dark, image, and video
  backgrounds.
- Require focused frame-time checks for animated or video-backed glass even
  though full performance profiling remains a later phase.

### `android-media3-compose`

This skill should cover the media behavior needed by visually rich ports:

- Local and remote Media3 sources.
- Active-page playback and player reuse for vertical pagers.
- Looping, pause, mute, buffering, error, and lifecycle handling.
- Audio focus and synchronized audio/video response playback.
- Queued media replacement at deterministic playback boundaries.
- Dual-player crossfade and transition cleanup.
- Test fixtures for static thumbnails, loading, playback, and failure states.

It should not claim WebRTC, camera, or microphone-call support unless the source
app actually implements those features.

### `android-visual-parity`

This skill should define the visual acceptance workflow:

- Name each reference state and capture it with deterministic fixture data.
- Pin platform, device profile, orientation, locale, theme, and font scale.
- Separate app-owned pixels from system-owned surfaces and allowed masks.
- Normalize reference and target content regions before comparison.
- Produce target, overlay, heatmap, and machine-readable summary artifacts.
- Use configurable pixel and structural thresholds instead of one global magic
  number.
- Record intentional differences with a reason and owner.
- Use screen recording and deterministic keyframes for video, morphing, and
  gesture-driven states.

## MCP Tool Surface

Phase 2.5 should add or upgrade typed tools in focused groups.

### Environment and session

- `android_doctor`: report Java, Gradle, Android SDK, platform-tools, emulator,
  build-tools, licenses, and actionable failures.
- `set_session_defaults`: store validated project root, module, variant,
  application ID, device or AVD, and output directory for the current MCP
  process.
- `get_session_defaults`: return the resolved session context.
- `clear_session_defaults`: remove the session context without touching project
  or device data.

### Project bootstrap

- `scaffold_compose_app`: create a Compose application only in an empty or
  explicitly approved directory and return every generated path and version
  choice.

The scaffold operation must fail rather than overwrite existing source.

### Emulator lifecycle

- `list_avds`: return available AVD definitions and relevant device metadata.
- `ensure_emulator`: reuse or boot the requested AVD and wait for
  `sys.boot_completed=1`, package manager readiness, and unlock readiness.
- `get_emulator_status`: return process and boot state.
- `stop_emulator`: shut down a plugin-started emulator cleanly.
- `wipe_emulator`: destructive and therefore requires explicit user approval.

### Build and app lifecycle

- `build_install_launch`: resolve the session, build the selected variant,
  locate and install the artifact, launch the app, and prove the expected
  package is foreground.
- `stop_app`: force-stop the selected package without clearing data.
- `relaunch_app`: stop and launch while preserving app data, then return fresh
  runtime evidence.

Compound tools should return the underlying commands and artifact paths so a
failure remains diagnosable.

### Runtime UI automation

- `snapshot_ui`: capture a fresh hierarchy with stable snapshot-scoped element
  references and interaction state such as enabled, focused, selected, checked,
  clickable, and scrollable.
- `wait_for_ui`: poll fresh snapshots for exists, gone, enabled, focused, text,
  or settled predicates.
- Ref-based tap, text-entry, and swipe tools should reject stale references after
  navigation or layout changes.

Existing hierarchy artifact tools remain available for durable evidence and
backward compatibility.

### Visual and motion evidence

- `compare_screenshots`: validate metadata, normalize content regions, apply
  approved masks, and write target, overlay, heatmap, and JSON summary artifacts.
- `record_screen`: capture a bounded device recording with explicit duration and
  artifact path for motion and media verification.
- Browser-mirror status should report frame health, including last successful
  frame time, dimensions, byte count, and nonblank validation.

### Tests

- `run_android_tests`: select module, variant, device, test class, and optional
  test method or runner arguments, then return structured counts, failures,
  duration, and JUnit artifact paths.

Full code coverage orchestration is not required in Phase 2.5.

## Porting Data Flow

1. Inspect source code and record reachable screens and states.
2. Use Build iOS Apps, when available, to launch the source app and capture
   reference artifacts.
3. Write a reference manifest with device, viewport, locale, theme, font scale,
   state ID, masks, and expected interaction.
4. Run `android_doctor` and set session defaults.
5. Scaffold the Android target if it does not exist.
6. Ensure the selected emulator is ready.
7. Port one vertical slice using the Compose, refactor, Liquid Glass, and media
   skills as applicable.
8. Build, install, launch, and capture a fresh UI snapshot.
9. Drive the Android app to the matching state with ref-based actions and waits.
10. Capture and compare visual artifacts.
11. Run focused Android tests.
12. Record accepted differences and proceed to the next slice only after the
    current slice has evidence.

## Error Handling and Safety

All new MCP tools should return structured failures with classification,
underlying commands, bounded output tails, artifact paths, and one to three next
actions.

Required safety behavior:

- Do not choose silently when multiple devices or AVDs are viable.
- Do not overwrite a non-empty scaffold destination.
- Do not wipe an emulator, clear app data, or uninstall without explicit user
  intent.
- Reject stale UI element references instead of tapping old coordinates.
- Fail visual comparison when reference metadata is incompatible unless the
  caller supplies an explicit normalization decision.
- Treat unsupported or disabled blur as a normal rendering-tier fallback, not a
  reason to render blank or illegible UI.
- Stop plugin-owned emulator, recording, log, and mirror sessions during normal
  cleanup.

## Testing Strategy

### Static tests

Add focused unit and contract tests for:

- Environment and SDK discovery.
- Session validation and clearing.
- Scaffold destination safety and generated project structure.
- AVD parsing, emulator command construction, readiness polling, and ownership.
- Compound build/install/launch failure propagation.
- Snapshot parsing, interaction states, reference freshness, and wait predicates.
- Screenshot metadata validation, normalization, masking, metrics, and artifact
  generation.
- Recording lifecycle and timeout cleanup.
- Structured Android test-result parsing.
- MCP registration and bootstrap smoke coverage for every new tool.

### Skill validation

- Validate every new or modified skill with the skill validator.
- Verify all referenced files and scripts exist.
- Keep `SKILL.md` files concise and route detail into focused references.
- Scan for placeholders, contradictory platform guidance, and unavailable tool
  names.

### Live acceptance fixture

Use an isolated temporary output directory and a known AVD to prove the complete
loop:

1. Run `android_doctor` successfully.
2. Scaffold a minimal Compose app containing deterministic text, controls,
   scrolling content, a media fixture, and a conditional glass fixture.
3. Ensure an emulator from a stopped state.
4. Build, install, launch, and prove foreground package and fresh UI snapshot.
5. Tap and type using fresh element references and verify a waited-for state.
6. Capture a screenshot and compare it against a known reference, exercising
   both pass and fail thresholds.
7. Record a short bounded screen video.
8. Run one unit test and one device test through `run_android_tests`.
9. Stop all plugin-owned sessions and the emulator.

The fixture proves plugin infrastructure. It does not modify `frontend2` or
claim that the product port itself is complete.

## Acceptance Criteria

Phase 2.5 is complete when:

- All seven new or expanded porting skills are actionable, reference-backed, and
  validated.
- Liquid Glass source detection, Android rendering tiers, fallbacks, licensing
  boundaries, and focused performance checks are documented.
- The environment, scaffold, session, emulator, app lifecycle, fresh UI,
  screenshot comparison, recording, and targeted-test tool contracts are
  implemented and registered.
- New static tests pass and the TypeScript MCP server builds.
- Plugin validation passes.
- The live acceptance fixture completes from a stopped emulator and leaves no
  plugin-owned process running.
- Visual comparison emits durable target, overlay, heatmap, and JSON artifacts
  for both a passing and intentionally failing comparison.
- Existing Phase 1 and Phase 2 tools remain backward compatible unless a
  separately documented breaking change is approved.
- Documentation explains the cooperative Build iOS Apps workflow and the
  screenshot-only fallback when that plugin is unavailable.
- The plugin is updated through the plugin-creator cachebuster and reinstall
  flow after implementation and verification.

Meeting these criteria makes the plugin ready to begin a separately scoped
`frontend2/AND` port. It does not claim that the application port, backend
integration, or store release is complete.

## Out of Scope

The following remain later phases unless a failing Phase 2.5 acceptance test
proves one is required:

- Full Perfetto, Macrobenchmark, Baseline Profile, and JankStats workflows.
- LeakCanary automation and heap-dump analysis.
- JDWP breakpoint, stack, variable, evaluation, and continue tools.
- Signed AAB, R8 mapping, bundletool, Play preflight, and publishing.
- App Actions, Assistant, widgets, shortcuts, and other Android system surfaces.
- General-purpose WebRTC, camera, and microphone calling.
- Billing and subscription integration.
- React Native, Flutter, and Kotlin Multiplatform targets.
- High-FPS browser streaming or Compose Preview hot reload.
- Duplicating XcodeBuildMCP or iOS Simulator management inside the Android
  plugin.

## Decisions

- 2026-07-10: User approved this design and authorized implementation-plan
  execution without another approval gate.
- 2026-07-10: Chose a focused Porting Ready phase instead of completing all
  Android equivalents of Build iOS Apps before the first app port.
- 2026-07-10: Chose cooperative source-side use of Build iOS Apps rather than
  duplicating Xcode and Simulator tooling.
- 2026-07-10: Chose native Compose output with no shared cross-platform runtime.
- 2026-07-10: Defined parity as matching app-owned visual experience while
  preserving Android-native system behavior.
- 2026-07-10: Added conditional Liquid Glass translation as a Phase 2.5
  requirement. It applies only where the source uses glass.
- 2026-07-10: Deferred full performance, memory, debugger, and release automation
  while requiring focused frame-time guardrails for animated glass and media.
