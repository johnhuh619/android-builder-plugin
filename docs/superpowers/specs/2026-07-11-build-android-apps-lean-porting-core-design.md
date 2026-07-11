# Build Android Apps Lean Porting Core Design

Status: Approved in conversation; awaiting written-spec review
Date: 2026-07-11

## Goal

Build Android Apps should make two workflows convenient and repeatable:

1. Port a native SwiftUI iOS application to a native Jetpack Compose Android
   application while preserving app-owned visual and experiential identity.
2. Create, build, run, inspect, and refine a conventional native Android app
   without requiring the user to assemble the Android toolchain workflow by
   hand.

Porting is the primary workflow. General Android app creation is a supported
path through the same scaffold, build, runtime, inspection, and Compose
guidance.

This design deliberately targets a useful first port rather than complete
feature parity with Build iOS Apps or a fully autonomous Android development
platform.

## Success Definition

The first milestone is complete when the plugin can:

- create a new Compose project, then build and run it on a managed Android
  emulator;
- inspect a representative SwiftUI screen and short interaction flow;
- guide an agent through implementing that slice in native Compose;
- collect Android screenshots and UI hierarchy evidence before and after the
  interaction;
- produce a result that preserves the source layout, color, typography,
  content, and app-owned interaction closely enough for review;
- preserve Android-native system behavior and record intentional platform
  differences; and
- complete the workflow without modifying `frontend2/AND` during plugin
  acceptance.

Automated pixel scoring, complete application porting, backend integration, and
store release are not milestone requirements.

## Current Baseline

The existing plugin already provides most execution primitives needed by the
lean workflow:

- Android environment diagnostics and validated process-scoped defaults;
- transactional Compose project scaffolding;
- Gradle project detection, task execution, debug APK assembly, and tests;
- device discovery, APK installation, application launch, data clearing, and
  uninstall operations;
- bounded and streaming logcat capture;
- screenshots and UIAutomator hierarchy artifacts;
- hierarchy-assisted and coordinate-based input actions;
- a managed browser mirror backed by ADB screenshots; and
- initial Compose, debugger, performance, memory, and release guidance.

The owned AVD and emulator lifecycle implementation is retained and must finish
its independent review and live boot/stop verification. It is the final
infrastructure item in this milestone.

## Scope Boundary

The MCP server surface is frozen at the current 38 registered tools after the
emulator lifecycle is finalized. The milestone does not add the previously
planned compound lifecycle, snapshot-reference, visual-diff, recording-health,
or structured test-result tools.

Implementation focuses on five skills:

- `ios-to-android-port`
- `android-project-scaffolding`
- expanded `android-compose-ui-patterns`
- `android-compose-view-refactor`
- `android-liquid-glass-porting`

Existing debugger, emulator-browser, performance-audit, memory-leak, and release
skills remain available and are not removed. They are not expanded or used as
milestone completion gates unless the representative port exposes a blocking
need.

Media3 guidance is included as an optional focused reference under Compose UI
patterns. It does not become a separate milestone-sized skill.

The prior Phase 2.5 design and 14-task plan remain historical records. This
design supersedes their remaining delivery scope. Completed foundation work is
kept; the unimplemented tool-expansion tasks are deferred rather than deleted.

## Architecture

### iOS reference side

When Build iOS Apps is available, it owns iOS-specific operations:

- build and launch the source application;
- navigate the Simulator to named source states;
- capture screenshots and runtime evidence; and
- identify SwiftUI structure and Liquid Glass usage.

Build Android Apps does not duplicate Xcode or Simulator management. When Build
iOS Apps is unavailable, the porting workflow accepts SwiftUI source,
user-provided screenshots, and state notes.

### Porting orchestration

`ios-to-android-port` owns the workflow, not platform implementation details. It
creates a small port manifest, selects one vertical slice, routes focused work
to the other skills, and prevents work from advancing without build and runtime
evidence.

The manifest records:

- screen and state identifiers;
- source evidence paths;
- target device profile, orientation, locale, theme, and font scale;
- layout, typography, color, asset, navigation, and motion observations;
- platform substitutions;
- Liquid Glass applicability and fallback choice;
- implementation and verification status; and
- intentional differences with reasons.

The manifest is written below the configured session `outputDir` by default.
It is not added to a product source repository unless the user explicitly asks
for durable in-repository documentation.

### Android target side

The target remains a conventional native Compose application. Existing MCP
tools own deterministic environment, scaffold, emulator, build, install,
launch, inspection, and input operations. Skills own design translation and
engineering judgment.

No cross-platform runtime, WebView shell, Flutter, React Native, or Kotlin
Multiplatform layer is introduced.

## Skill Responsibilities

### `ios-to-android-port`

- Inventory reachable source screens, states, transitions, gestures, assets,
  and system integrations.
- Separate app-owned appearance from platform-owned behavior.
- Choose one vertical slice and maintain its port manifest.
- Route scaffold, Compose, refactor, Liquid Glass, and optional media work.
- Require build, launch, screenshot, hierarchy, and interaction evidence before
  moving to the next slice.

### `android-project-scaffolding`

- Create a maintainable native Compose project through the existing
  transactional scaffold tool.
- Explain namespace, application ID, SDK, package, module, and output choices.
- Refuse to overwrite non-empty source and avoid machine-specific or secret
  configuration.
- Support the same entry path for a new Android-only application.

### `android-compose-ui-patterns`

- Map SwiftUI layout, state, effects, navigation, lists, forms, sheets, focus,
  keyboard, system bars, insets, gestures, animation, accessibility, and media
  hosting to idiomatic Compose patterns.
- Preserve source product identity without imitating iOS-owned system behavior.
- Include focused, indexed references rather than an oversized root skill.
- Include Media3 lifecycle and fixture guidance only when the source slice uses
  media.

### `android-compose-view-refactor`

- Translate large SwiftUI or Compose views into explicit screen state, events,
  state holders, platform adapters, and reusable composables.
- Preserve behavior while improving previewability, stable identity,
  recomposition boundaries, and testability.
- Avoid speculative architecture unrelated to the selected slice.

### `android-liquid-glass-porting`

- Activate only when the source uses Liquid Glass or the user explicitly
  requests it.
- Map source grouping, interactive controls, transitions, tint, highlights,
  and fallbacks to an app-owned Android API.
- Select a supported shader/blur treatment when appropriate and a legible
  static tonal treatment otherwise.
- Preserve hierarchy, contrast, touch semantics, and reduced-motion behavior.
- Never copy Apple frameworks, SF Symbols, fonts, or protected design assets.

## Workflows

### iOS-to-Android port

1. Inspect the source app and capture named source states.
2. Record structure, tokens, assets, state, navigation, interaction, motion,
   platform behavior, and conditional Liquid Glass use.
3. Detect an existing Android target or create an isolated Compose target.
4. Implement one screen or short interaction flow at a time.
5. Build, install, launch, and prove the expected package is running.
6. Capture screenshots and fresh UI hierarchy artifacts.
7. Exercise one representative interaction and capture the resulting state.
8. Compare source and target evidence side by side, then refine visible and
   behavioral differences.
9. Record accepted Android substitutions and advance only after review.

### New Android application

The Android-only path starts at project detection or scaffolding, then uses the
same Compose, build, runtime, inspection, and iteration loop. It does not create
an empty port manifest or require iOS evidence.

## Error Handling And Safety

- Treat the iOS source as read-only unless the user explicitly requests a
  source-side change.
- Never scaffold over a non-empty target.
- Never silently choose among multiple projects, modules, devices, or AVDs.
- Require explicit intent for app-data clearing, uninstall, or AVD reset.
- Keep backend and API integration outside acceptance; use deterministic fixture
  data to reproduce user-visible states.
- Classify unsupported source behavior as `equivalent`, `android-substitution`,
  or `intentionally-omitted` instead of silently dropping it.
- Treat unsupported or inappropriate blur as a normal Liquid Glass fallback,
  never as a reason to render blank or illegible content.
- Stop at the failing slice when build, launch, or evidence capture fails and
  report the cause plus concrete recovery actions.
- Clean up only plugin-owned processes and isolated acceptance artifacts.

## Testing And Acceptance

### Static verification

- Run the complete MCP test suite and TypeScript build.
- Validate the plugin manifest and all five milestone skills.
- Verify every referenced file, command, and MCP tool name.
- Scan skill content for placeholders, contradictory platform guidance, and
  unavailable capabilities.
- Complete independent review of emulator ownership and reset safety.

### Live infrastructure verification

- Diagnose the installed Android environment.
- Scaffold an isolated Compose application.
- Start a known stopped AVD, build, install, and launch the application.
- Capture a screenshot and hierarchy artifact.
- Stop the plugin-owned emulator and verify cleanup.
- Never exercise real AVD reset during acceptance.

### Real porting acceptance

1. Select a representative SwiftUI screen and one short interaction from
   `frontend2/IOS`, read-only.
2. Port the slice into a separate temporary Android project using the new
   plugin workflow.
3. Build, install, and launch it on the known AVD.
4. Capture source and target evidence for the initial and interacted states.
5. Review layout, color, typography, content, motion where applicable, and
   interaction behavior.
6. Record intentional Android differences and clean up plugin-owned resources.

The acceptance fixture proves that the plugin can guide a real port. It does
not modify `frontend2/AND`, integrate the backend, or claim the full product has
been ported.

## Deferred Work

- Compound build/install/launch and relaunch MCP tools.
- Snapshot-scoped element references and polling predicates.
- Automated screenshot normalization, masks, pixel metrics, heatmaps, and
  threshold gates.
- Managed screen-recording and mirror frame-health analysis.
- Structured targeted-test result aggregation.
- Full Perfetto, Macrobenchmark, Baseline Profile, and JankStats workflows.
- Automated heap and leak analysis.
- JDWP debugger primitives.
- Signed release, Play preflight, publishing, App Actions, widgets, shortcuts,
  billing, and general real-time media workflows.

Any deferred item may return as a separately approved phase when a real porting
failure demonstrates the need.

## Delivery Sequence

1. Finish and verify the retained owned-emulator lifecycle work.
2. Implement and validate the five lean skills and their focused references.
3. Update plugin documentation for cooperative Build iOS Apps usage and the
   screenshot/source fallback.
4. Run static and live infrastructure verification.
5. Run the real representative-slice porting acceptance.
6. Apply the plugin-creator cachebuster and reinstall flow only after all gates
   pass.

## Decisions

- 2026-07-11: Porting is the primary workflow; convenient native Android app
  creation is the secondary workflow.
- 2026-07-11: Chose Lean Porting Core instead of completing all Android
  equivalents of Build iOS Apps.
- 2026-07-11: Froze the MCP surface after the retained emulator lifecycle and
  deferred the planned advanced tool expansion.
- 2026-07-11: Kept cooperative use of Build iOS Apps for iOS-side evidence.
- 2026-07-11: Kept native Compose output and Android-native system behavior.
- 2026-07-11: Kept conditional Liquid Glass translation but reduced Media3 to a
  focused optional Compose reference.
- 2026-07-11: Defined completion through one real representative porting slice,
  not through full `frontend2` application parity.
