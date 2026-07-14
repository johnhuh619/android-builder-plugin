# Phase 3A Performance Cognitive-Debt Record

Date: 2026-07-14

## Delivered Changes

Phase 3A adds a typed performance domain and six MCP tools while retaining all
38 prior tools (44 total): read-only inspection, setup planning/application,
session execution, bounded Perfetto capture, and baseline-update review. The
domain validates versioned configuration, physical-device policy, compatible
relative baseline comparison, strict Gradle setup recognition, external session
artifacts, secret-redacted command evidence, and all five terminal session
statuses.

The generated benchmark module now includes an AGP 9 namespace/compile SDK
shape and a Java Macrobenchmark, Baseline Profile, and UI Automator harness
driven by the reviewed scenario asset. Scenario IDs are passed explicitly as
instrumentation arguments, preventing a session from silently measuring a
different first scenario. Macrobenchmark tasks enable only Macrobenchmark
rules; Baseline Profile tasks enable only Baseline Profile rules. Session
output records one summary and manifest in an exclusive external directory;
successful output is redacted as carefully as failures.

## Decision Table

| Decision | Alternatives considered | Choice and reason | Consequence |
| --- | --- | --- | --- |
| Existing-file setup mutation | Path check then rename/unlink; broad Gradle rewrite | Return an exact `manual_required` preview | Node/POSIX has no exposed inode-conditional final-leaf replacement/deletion, so automatic overwrite/rollback could remove a user's racing replacement. |
| Missing config creation | Reuse/create with normal writes | Revalidated `O_EXCL` create-only transaction | A recognized existing benchmark chain can safely get a missing config; stale/collision paths fail closed and remain for recovery. |
| Gradle inspection | Execute Gradle or parse arbitrary DSL | Closed lexical KTS/Groovy grammar, DSL-specific quoting, static catalog aliases only | More projects take a manual route, but invalid or dynamic syntax cannot be mistaken for plugin ownership. |
| Benchmark compatibility | Guess semver across AGP/Gradle | One fixture-proven Gradle 9.1.0 / AGP 9.0.1 / JDK 17 row | No project-wide upgrade, `newDsl` toggle, wrapper change, or version-catalog rewrite. |
| Device selection | Auto-pick ADB device or permit AVD measurement | Explicit selected physical device only | Safer comparison semantics; emulator remains fixture-only. |
| Baseline mutation | Automatically replace config after a pass | Manual exact config patch for first-baseline candidates | Existing config overwrite has the same final-leaf CAS limitation; regressions are never normalized. |
| Baseline Profile storage | Copy generated profiles into target source by default | Generated target config sets `saveInSrc = false` | Runtime generation stays in Gradle build intermediates; a versioned source-profile change is an explicit manual decision. |
| Macrobenchmark evidence | Infer values from Gradle stdout | Find one fresh AndroidX host JSON report, copy it to the external session directory, then parse it | A successful Gradle process without an unambiguous JSON report is `inconclusive`, not a fabricated result. |
| Scenario expressiveness | Accept values the generic Java harness cannot execute exactly | Reject unsafe IDs, custom launch activities, launch timeouts, and swipe-duration overrides; preserve launch mode, idle timeout, and swipe distance | Fewer configuration shapes are accepted, but accepted configuration maps directly to generated benchmark behavior. |
| Perfetto interpretation | Heuristic root-cause attribution | Bounded capture, nonempty trace proof, metadata handoff | The Perfetto UI remains the diagnostic authority. |

## Alpha Dependency and AGP 9 Tradeoff

Benchmark/Baseline Profile plugin `1.5.0-alpha07` is deliberately pinned for
the sole accepted AGP 9 fixture shape. This trades broad stability claims for a
known compatibility row. The plugin neither upgrades a target project nor
guesses newer/older combinations. Add a new row only after a separately
recorded build/measurement fixture proves it.

## Privacy and Ownership Boundary

`.android-performance/config.json` contains reviewed scenarios, thresholds,
and aggregate baseline values. It excludes serials, raw command output,
traces, benchmark JSON, JUnit files, and secrets. External artifact manifests
mask command, stdout, and stderr tails for both success and failure. Runtime
session work does not mutate tracked source: AndroidX transiently writes its
standard Gradle `build/` products, and the plugin copies the accepted JSON
report and explicit Baseline Profile file into the requested external
directory. Setup and baseline review are the only source-facing routes and
existing-file changes are manual-only.

## Residual Risks and Deferred Work

- The generated Java harness is covered by source/template and API-signature
  contracts, not a completed connected-device Gradle compilation in this
  record. A compatible JDK 17/SDK fixture remains required to compile the
  generated Android test source against the pinned alpha artifacts.
- Fixture acceptance needs an explicitly launched managed AVD, a manually
  reviewed setup chain, and a compatible JDK/toolchain. It never establishes
  performance quality.
- Physical-device live acceptance requires an available fixed device, policy
  qualification, compatible baseline, Macrobenchmark/Profile output, and any
  configured nonempty trace. No physical device was connected during this
  work, so no quantitative pass/regression is asserted.
- Existing Gradle/config mutation and cleanup remain manual because safe
  final-leaf CAS is absent from the runtime API. If a future runtime exposes a
  genuinely inode-conditional replacement/deletion primitive, design and
  adversarial race tests must be revisited before enabling it.
- Macrobenchmark output parsing accepts only one fresh host JSON report with
  bounded structured metric forms; absent, ambiguous, or unsupported output is
  `inconclusive`, not a fabricated metric. Profile generation also requires an
  explicit regular file below the target's transient `build/` tree that can be
  copied create-only to external evidence.

## Verification Evidence

See the [acceptance record](2026-07-14-phase3a-acceptance.md). Final static
verification records the full Vitest suite, TypeScript build, skill validator,
plugin validator, script help checks, and whitespace check. No raw artifacts
are committed. The acceptance record explicitly distinguishes these verified
static facts from unavailable fixture/live evidence.

## Historical and Future Boundaries

Phase 1 contract discrepancies remain historical technical debt; Phase 3A
does not relabel them resolved. Phase 3B memory/leak work (heap, LeakCanary,
JDWP, retained objects) and Phase 4 release/signing/publishing remain out of
scope. CI/device farms, dashboards, cloud upload, generic visual-diff tools,
and automated root-cause analysis are also excluded.

## Follow-up Triggers

1. Add a compatibility row only after a clean fixture build and documented
   AndroidX/AGP evidence.
2. Run live acceptance when a selected physical device is available; attach
   only sanitized manifest paths/status to the acceptance record.
3. Revisit automatic existing-file changes only with a proven final-leaf CAS
   primitive and race tests.
4. Start Phase 3B only with a separately approved memory/leak design.
