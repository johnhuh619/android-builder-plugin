# Build Android Apps Phase 3A Performance Measurement Design

Status: Approved for implementation
Date: 2026-07-14

## Goal

Extend Build Android Apps with a safe, evidence-backed performance workflow for
arbitrary existing native Android projects. The workflow collects real
performance measurements from an explicitly selected physical Android device,
produces durable artifacts, and compares results against a reviewed,
project-specific baseline.

Phase 3A delivers performance measurement. Memory and leak analysis remain a
separate future Phase 3B effort.

## Success Definition

Phase 3A is complete when the plugin can:

- inspect an existing Android Gradle project without modifying it;
- validate a versioned declarative performance configuration and report whether
  the project already has a supported benchmark setup;
- show every proposed project change and require exact user confirmation before
  adding a plugin-owned benchmark setup;
- execute declared startup and interaction scenarios on an explicitly selected
  physical device;
- collect Macrobenchmark results, Baseline Profile evidence, configured
  Perfetto trace artifacts, lint output, and a machine-readable session
  summary;
- compare compatible measurements to a project-specific, device-specific
  baseline using configured relative thresholds;
- distinguish a valid performance regression from a tool or environment
  failure; and
- leave raw artifacts outside the source tree while keeping reviewed scenario
  definitions and baseline summaries version controlled in the project.

## Scope

### Included

- Existing native Android Gradle projects, with a standalone Compose fixture for
  plugin acceptance.
- Read-only project inspection by default.
- Explicitly approved setup of a dedicated ":performance-benchmark" module when
  no supported user-owned benchmark setup already exists.
- Macrobenchmark measurement of declared cold-start, warm-start, and
  interaction or scroll journeys.
- Baseline Profile generation and verification through the supported benchmark
  setup.
- Bounded Perfetto trace capture plus a concise summary of trace metadata and
  selected metrics. Detailed root-cause analysis remains in the Perfetto UI.
- Advisory Android lint execution and reporting.
- Versioned project configuration, reviewed device-specific baselines, raw
  output-directory artifacts, and CI-consumable JSON summaries.

### Excluded

- Phase 2.5 visual-diff, recording, snapshot-reference, polling, and structured
  generic test-result tools.
- Quantitative performance gating on emulators.
- Universal performance budgets or a shared cross-project baseline.
- Automatic diagnosis of a Perfetto root cause.
- CI-provider workflows, dashboards, device-farm management, or cloud upload.
- Memory, heap, LeakCanary, JDWP, release signing, publishing, and system-surface
  work.
- Automatic rewriting of unsupported Gradle layouts or existing user-owned
  benchmark modules.

## Phase Boundary

The Lean Porting Core's 38-tool MCP freeze remains valid for its porting
milestone. This separately approved Phase 3A expands the MCP surface from 38
to 44 only through the six performance tools below. It does not revive the
superseded 49-tool Phase 2.5 plan or claim any of its deferred capabilities.

Before Phase 3A live acceptance, the existing non-destructive Phase 1/2 smoke
workflow must be refreshed against the current code and a selected device. The
historical Phase 1 contract discrepancies remain explicitly tracked technical
debt; they do not expand Phase 3A unless they block its workflow.

## Architecture

The system has three ownership domains:

1. Versioned project configuration. A small reviewed file defines the target,
   scenarios, device eligibility policy, thresholds, and approved baseline
   summaries.
2. The MCP performance session. Typed tools inspect, plan, prepare, run,
   capture, compare, and report without silently selecting projects, devices,
   or write targets.
3. Output-directory evidence. Raw Macrobenchmark, Gradle, lint, Baseline
   Profile, Perfetto, and JSON artifacts are written under the user-selected
   output directory for local inspection or later CI collection.

The session proceeds in this order:

1. Inspect the project and configuration without writing.
2. Qualify the selected physical device and baseline compatibility.
3. Produce a setup plan; if changes are needed, obtain exact confirmation
   before writing.
4. Execute lint and the declared Macrobenchmark scenarios.
5. Generate or verify the Baseline Profile. Capture a bounded Perfetto trace
   when the selected scenario requests trace evidence.
6. Write evidence, compare compatible measurements, and emit one summary with
   a terminal status.

Managed AVDs remain useful for fixture and setup validation only. They are
never accepted as quantitative performance-baseline devices.

## Versioned Configuration And Baselines

The project-owned configuration lives at:

~~~
.android-performance/config.json
~~~

It is intentionally small, JSON-only, and checked into version control. JSON
avoids adding a configuration parser dependency to the MCP server.

The configuration contains:

- schema version;
- target Gradle module, variant, application ID, and optional launch activity;
- a device eligibility policy, including physical-device requirement, minimum
  battery percentage, allowed thermal state, and required display properties;
- named scenarios;
- relative per-metric thresholds; and
- baseline summaries keyed by target, scenario, and device fingerprint.

A scenario has an immutable ID, a kind of "startup" or "journey", and a
declarative action list. Supported actions are bounded launch, wait-for-idle,
selector-based tap, text entry, and swipe operations. Selectors use stable
resource ID, content description, text, or class constraints; coordinate-only
actions are not accepted as baseline scenarios.

A baseline key includes the target module and variant, scenario ID, Android
build fingerprint, ABI, display characteristics, and configured metric names.
Device serials are runtime inputs and are not stored in version control.
Measurements with a different baseline key are not compared.

The configuration stores only reviewed aggregate baseline values and
thresholds. Raw command output, traces, profile artifacts, benchmark JSON, and
JUnit files never enter this file.

## Project Setup Ownership

"plan_performance_setup" is read-only. It returns every intended path, the
before/after content or bounded patch for an existing build file, a file
identity snapshot, and a confirmation token derived from that plan.

"apply_performance_setup" requires the exact unexpired confirmation token. It
revalidates all file identities immediately before writing. Because Node/POSIX
does not expose an inode-conditional final-leaf replacement or deletion API,
plans that would patch an existing Gradle or config file are exact
`manual_required` previews with no write token. Only revalidated exclusive
create-only paths may be applied automatically. It may create:

- ".android-performance/config.json";
- a dedicated "performance-benchmark/" Gradle module;
- the corresponding "settings.gradle" or "settings.gradle.kts" inclusion; and
- only the narrowly recognized Gradle declarations needed for AndroidX
  Macrobenchmark and Baseline Profile generation.

Every generated source file carries a plugin ownership marker. Existing
benchmark modules, unrecognized Gradle layouts, symlinked targets, or a changed
plan identity cause a safe failure with no write. The setup tool never
overwrites a user-owned module or build-script section. On a transaction
failure, it preserves invocation-created paths with recovery guidance rather
than risking pathname-based rollback deletion after a user replacement.

If a project already has a recognized benchmark and Baseline Profile setup,
the tool maps the configuration to it and does not create a second module.

## MCP Surface

| Tool | Write behavior | Responsibility |
| --- | --- | --- |
| inspect_performance_project | Read-only | Detect project, target modules, Gradle/AGP compatibility, existing benchmark setup, lint tasks, and configuration validity. |
| plan_performance_setup | Read-only | Return an explicit setup plan, file identities, ownership constraints, and exact confirmation token. |
| apply_performance_setup | Explicitly confirmed writes only | Apply a still-valid plan transactionally and return every created or changed path. |
| run_performance_session | Writes only below the output directory | Qualify the selected physical device, run advisory lint and declared Macrobenchmark/Profile work, collect evidence, compare a compatible baseline, and write the session summary. |
| capture_perfetto_trace | Writes only below the output directory | Capture a bounded trace for a selected package and device, then return trace metadata and a concise metric summary. |
| update_performance_baseline | Read-only exact manual preview | Return a compatible first-baseline patch from a successful measured session. Existing config replacement is never automatically applied. |

The existing generic Gradle, ADB, screenshot, hierarchy, and artifact tools
remain primitives. A Phase 3A success or regression is reported only through
the typed performance result contract.

Running a performance session does not change tracked project source outside a
previously approved setup plan. Normal Gradle build-cache activity (including
AndroidX host JSON reports) is treated as an environment-side build product;
the plugin copies the one accepted report to external evidence before parsing.

## Device Qualification

Quantitative sessions require an explicitly supplied device ID. The tool
rejects emulator devices and never auto-selects among multiple devices.

Before measurement, the session records and evaluates:

- physical-device status;
- Android build fingerprint, ABI, SDK level, display dimensions, density, and
  refresh characteristics;
- screen lock state;
- battery and charging state;
- thermal state; and
- configuration compatibility with the selected baseline.

The default configuration policy requires a physical device, at least 80%
battery unless charging, an unlocked device, and no thermal state above
"LIGHT". A project may tighten those requirements in its reviewed
configuration; it cannot loosen the physical-device requirement for a
quantitative baseline.

## Measurement, Evidence, And Comparison

"run_performance_session" runs each named scenario with the selected target
and device. It collects:

- Macrobenchmark raw output and parsed startup, frame, and scroll metrics;
- Baseline Profile generation or verification output;
- advisory lint output;
- Gradle and JUnit outputs where produced;
- device qualification data;
- bounded Perfetto trace artifacts for scenarios configured to capture them; and
- "performance-summary.json" plus an artifact manifest.

Lint warnings and non-blocking lint findings are recorded in the summary but do
not prevent a benchmark run. A Gradle failure that makes the target or benchmark
unbuildable is a measurement failure.

The session compares only compatible baseline keys. Each metric is evaluated
against its configured relative threshold. A result over threshold is
"regressed", not a command failure. Insufficient samples, unstable metrics, or
partially parsed evidence are "inconclusive"; the plugin does not convert them
to a pass.

"update_performance_baseline" is a separate, explicit action. It accepts only
a successful, compatible measured session and requires exact confirmation. It
does not normalize a regression by silently replacing the baseline.

## Result Contract And Error Handling

Every session writes one JSON summary containing:

- status: "passed", "regressed", "inconclusive", "blocked", or "failed";
- project, target, scenario, and selected device context;
- device qualification and baseline-key compatibility;
- metric values, baseline values, relative changes, and applied thresholds;
- lint status and advisory findings;
- artifact paths and a manifest;
- bounded command-output tails with secret values redacted; and
- concrete next actions.

| Status | Meaning |
| --- | --- |
| blocked | Preconditions failed before a valid measurement, such as missing consent, unsupported project layout, an emulator, device-policy failure, or baseline incompatibility. |
| failed | A required command or capture failed during execution. Partial evidence remains available. |
| inconclusive | Measurement completed but cannot support a pass/fail claim because evidence is incomplete, unstable, or advisory-only. |
| regressed | Measurement succeeded and exceeded a compatible relative threshold. |
| passed | Measurement succeeded and stayed within all applicable thresholds. |

No failure path deletes partial traces or raw outputs. Cleanup removes only
temporary files and plugin-owned setup artifacts proven to belong to the
current transaction. Existing user artifacts and benchmark modules are
preserved.

## Perfetto Behavior

The plugin captures a bounded trace under the output directory, verifies that
it is non-empty and associated with the requested device/session, and writes a
summary containing duration, device context, selected timing metrics, and the
trace path. It does not claim to identify a root cause automatically. The
summary directs detailed investigation to the Perfetto UI.

## Skills And Documentation

"android-performance-audit" becomes the orchestration skill for Phase 3A. It
routes work through inspection, consent-aware setup, physical-device
qualification, scenario execution, evidence comparison, and review. Focused
references describe:

- configuration and scenario authoring;
- benchmark and Baseline Profile setup constraints;
- device qualification;
- Perfetto capture and interpretation handoff;
- baseline review and update;
- failures and recovery; and
- static, fixture, and live verification.

The README documents the Phase 3A capability, the physical-device requirement
for quantitative claims, setup consent, artifact locations, and the non-goals.
Existing porting and Phase 1/2 compatibility text remains intact.

## Testing And Acceptance

Testing has four layers:

1. Unit tests cover configuration schema validation, scenario parsing,
   device-fingerprint compatibility, metric comparison, threshold semantics,
   trace metadata parsing, secret masking, and result-status classification.
2. MCP contract tests cover registration, schemas, confirmation-token
   validation, no-write-before-consent behavior, ownership conflicts,
   interruption safety, output-manifest generation, and distinct terminal
   statuses.
3. Fixture integration tests use a managed AVD and a disposable Compose project
   to prove inspection, planning, explicitly approved setup, build
   configuration, lint routing, and write boundaries. They do not make
   quantitative performance claims.
4. Live acceptance uses an explicitly selected fixed physical device and an
   isolated acceptance Android project. It captures a baseline-compatible
   scenario, Macrobenchmark evidence, a Baseline Profile result, a non-empty
   Perfetto trace, and a machine-readable summary.

Acceptance also proves:

- rejected consent, ownership conflict, and unsupported project cases leave
  source files unchanged;
- a device/fingerprint mismatch blocks comparison rather than creating a new
  baseline;
- a deterministic fixture result that exceeds a threshold produces
  "regressed";
- lint findings remain advisory while a build-blocking failure is "failed";
- raw artifacts are outside the source tree and are listed in the manifest;
- the complete MCP test suite, TypeScript build, plugin validation, and skill
  validation pass; and
- the refreshed Phase 1/2 non-destructive live smoke passes before the Phase 3A
  physical-device acceptance.

## Delivery Sequence

1. Add pure performance configuration, qualification, comparison, trace-summary,
   and result-contract modules with unit tests.
2. Add typed MCP tools and contract tests without changing the existing
   primitives' behavior.
3. Add read-only inspection and deterministic setup planning.
4. Add confirmation-gated transactional setup for supported Gradle layouts.
5. Add Macrobenchmark, Baseline Profile, lint, trace, artifact, and comparison
   orchestration.
6. Expand the performance skill and its focused references.
7. Add fixture integration coverage and refresh the Phase 1/2 smoke evidence.
8. Run the fixed-physical-device acceptance and review its artifacts.
9. Update README and plugin metadata only after all verification gates pass.

## Decisions

- Phase 3A is a typed performance-session capability, not a skill-only guide.
- Existing Android projects are the supported target; a generated Compose app
  exists only for plugin fixture verification.
- Project mutation is opt-in, planned first, exactly confirmed, and
  transactionally bounded.
- Baseline Profile generation and verification are included.
- Perfetto provides capture and concise summary, not automated root-cause
  analysis.
- Quantitative claims require a fixed physical device; AVDs are fixture-only.
- Baselines are project-specific, device-specific, and relative-threshold
  based.
- Scenarios and baseline summaries are version controlled; raw evidence stays
  in the output directory and CI artifacts.
- Lint is advisory for performance sessions.
- Phase 3B memory/leak analysis and Phase 4 release work remain separate.
