# Build Android Apps Phase 3A Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use
> `superpowers:subagent-driven-development` (recommended) or
> `superpowers:executing-plans` to implement this plan task-by-task. Steps use
> checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a safe, evidence-backed Phase 3A performance workflow for
existing native Android projects: explicit physical-device measurement,
Macrobenchmark and Baseline Profile evidence, optional bounded Perfetto trace
capture, project-specific relative baseline comparison, and durable JSON
artifacts.

**Architecture:** Keep all current MCP primitives behaviorally unchanged and
add a small `mcp-server/src/performance/` domain layer. Six typed MCP tools
validate project/configuration/device context explicitly rather than inheriting
session defaults. A strict lexical Gradle inspector supports a deliberately
narrow, static KTS/Groovy setup shape; a confirmation-gated transactional
writer adds only plugin-owned setup. Measurement writes only to an external
exclusive output directory and always preserves partial evidence.

**Tech Stack:** TypeScript 5.5, Node.js 20+, Vitest 2, MCP SDK, Zod, Android
ADB/Perfetto, AndroidX Macrobenchmark and Baseline Profile Gradle Plugin
`1.5.0-alpha07`, ProfileInstaller `1.4.1`, Gradle 9.1.0, AGP 9.0.1, JDK 17,
and Markdown Codex skills.

## Global Constraints

- Execute implementation in an isolated Git worktree created through
  `superpowers:using-git-worktrees`; do not modify the user-owned untracked
  `.claude-plugin/` or `.codex/` contents.
- This is **Phase 3A performance only**. Do not reopen Phase 2.5 tools, Phase
  3B memory/leak analysis, or Phase 4 release/publishing work.
- The existing Lean Porting Core tools remain intact. The MCP registry expands
  only from 38 to 44 through the six named performance tools below.
- Every performance tool requires an explicit `cwd`; device/session tools also
  require an explicit nonblank `deviceId` and absolute `outputDir`. They must
  not inherit implicit project/device/output defaults from `SessionDefaults`.
- Quantitative measurement requires a caller-selected physical Android device.
  Never auto-select a device or present an AVD measurement as a comparative
  performance result.
- `plan_performance_setup` is read-only. `apply_performance_setup` requires an
  exact, single-use, expiring confirmation token bound to a reviewed plan and
  immediately revalidated file identities. `update_performance_baseline`
  returns only an exact manual patch because existing config replacement lacks
  a safe final-leaf compare-and-swap primitive.
- Runtime sessions never change tracked project source. The only allowed source
  writes are a previously confirmed setup transaction and a deliberately
  reviewed manual baseline patch. Gradle caches/build directories are
  environment products; accepted host JSON is copied to external evidence.
- Raw trace/log/JUnit/benchmark output must live only in the requested output
  directory outside the project root. Do not add `.android-performance/` to
  `.gitignore`: its reviewed `config.json` is intentionally versioned in the
  target project.
- Preserve user-owned benchmark modules and unknown Gradle layouts. Reject
  symlinks, stale paths, partial setup, ambiguous scripts, and unsupported
  layouts with a safe `blocked` result and a manual route; never attempt a
  broad Gradle rewrite.
- All setup mutations use `lstat`/no-follow identity checks and exclusive
  creation for new paths. This runtime has no exposed inode-conditional
  final-leaf replacement or deletion primitive, so a plan touching an existing
  Gradle/config file is manual-only; automatic transactions apply only safe
  create-only paths and preserve invocation-created paths for recovery rather
  than risking pathname-based rollback deletion.
- Use test-driven development: write or extend a focused failing test before
  implementation code for each task. Keep direct production changes scoped to
  the listed paths.
- Use only official Android documentation for AndroidX/Perfetto compatibility
  claims. The key sources are the Android Macrobenchmark overview, Baseline
  Profile setup documentation, Perfetto tooling documentation, and AndroidX
  Benchmark release notes.
- Do not describe a run as root-cause analysis. Perfetto output is a bounded
  capture plus concise metadata/selected metric summary; detailed diagnosis is
  deliberately handed off to the Perfetto UI.
- A fixed physical-device acceptance is mandatory before claiming Phase 3A is
  fully complete. If hardware is unavailable, finish all static/fixture work,
  retain its evidence, and report the live acceptance as the sole factual
  external blocker rather than inventing a performance claim.

---

## Public Contract

### Registered MCP tools

| Tool | Input | Write behavior | Terminal result |
| --- | --- | --- | --- |
| `inspect_performance_project` | `{ cwd }` | None | Recognized config/setup/compatibility and supported route |
| `plan_performance_setup` | `{ cwd, configuration? }` | None | Exact files, previews, snapshots, digest, token, expiry |
| `apply_performance_setup` | `{ cwd, confirmationToken }` | Confirmed project setup only | Created/changed paths or safe no-write failure |
| `run_performance_session` | `{ cwd, deviceId, outputDir, scenarioIds? }` | Output directory only | Durable performance summary with one terminal status |
| `capture_perfetto_trace` | `{ deviceId, packageName, outputDir, durationMs, categories? }` | Output directory only | Nonempty trace plus concise trace metadata |
| `update_performance_baseline` | `{ cwd, summaryPath, confirmationToken? }` | Read-only manual preview | Returns an exact compatible first-baseline patch; token-based existing-file apply is intentionally unavailable |

The valid terminal statuses are `passed`, `regressed`, `inconclusive`,
`blocked`, and `failed`. A measured value above a compatible threshold is
`regressed`, never a command failure. A missing initial baseline may produce a
successful measurement with `baseline.state: "missing"`; it is eligible for a
separately confirmed first-baseline update but makes no before/after claim. A
present incompatible baseline is `blocked` rather than silently replaced.

### Versioned configuration shape

`<project>/.android-performance/config.json` uses schema version 1. Its
normalized model is:

```ts
export interface PerformanceConfig {
  schemaVersion: 1;
  target: {
    module: string;
    variant: string;
    applicationId: string;
  };
  devicePolicy: {
    requirePhysicalDevice: true;
    minBatteryPercent: number; // 80..100
    allowChargingBelowMinimum: boolean;
    requireUnlocked: true;
    maximumThermalState: 'NONE' | 'LIGHT';
    display: { widthPx: number; heightPx: number; densityDpi?: number; refreshRateHz?: number };
  };
  scenarios: PerformanceScenario[];
  thresholds: Record<string, { maxRelativeRegression: number }>;
  baselines: Record<string, PerformanceBaseline>;
}

export type PerformanceScenario = {
  id: string;
  kind: 'startup' | 'journey';
  actions: ScenarioAction[];
  capturePerfetto?: { durationMs: number; categories: string[] };
};

export type ScenarioAction =
  | { type: 'launch'; mode: 'cold' | 'warm' }
  | { type: 'waitForIdle'; timeoutMs: number }
  | { type: 'tap'; selector: UiSelector }
  | { type: 'typeText'; selector: UiSelector; text: string }
  | { type: 'swipe'; selector: UiSelector; direction: 'up' | 'down' | 'left' | 'right'; distance: 'short' | 'medium' | 'long' };

export interface UiSelector {
  resourceId?: string;
  contentDescription?: string;
  text?: string;
  className?: string;
}
```

At least one selector field is required for every UI action. Coordinate-only
actions, serial numbers, raw artifact paths, secret-bearing command values, and
unbounded metric data are invalid in configuration. A baseline key contains
target module/variant, scenario ID, device fingerprint (build fingerprint, ABI,
SDK, display data), and metric names; it never contains a device serial.

### Supported setup compatibility matrix

| Project tuple | Auto-setup status | Generated dependencies | Rationale |
| --- | --- | --- | --- |
| Scaffold fixture: Gradle 9.1.0, AGP 9.0.1, JDK 17 | Supported and live-fixture tested | Benchmark plugin + Macrobenchmark `1.5.0-alpha07`, ProfileInstaller `1.4.1` | Benchmark 1.5 alpha contains the Baseline Profile Gradle Plugin AGP 9 new-DSL compatibility fix. |
| Any other AGP/Gradle tuple | Read-only inspection; auto-setup only after an exact fixture-proven compatibility entry is added | None | Avoid an untested semver guess or a project-wide toolchain mutation. |

Do not write `android.newDsl=false`, modify `gradle.properties`, upgrade the
wrapper/AGP, edit app manifests, change app source, or alter version catalogs.
The alpha dependency is an explicit, documented tradeoff, not an unmarked
default.

### Narrow accepted Gradle layout

Auto-setup accepts only a real non-symlink project root with exactly one
settings file, a selected non-root Android app module, static KTS *or* Groovy
root/target `plugins {}` blocks, a static target `dependencies {}` block,
`google()` plugin management repository, a statically resolvable AGP version,
and no existing or partial benchmark chain. It changes only:

```text
settings.gradle[.kts]                  include ":performance-benchmark"
build.gradle[.kts]                     plugin declarations with ownership markers
<target>/build.gradle[.kts]            baseline-profile plugin/dependencies with markers
.android-performance/config.json       new reviewed configuration
performance-benchmark/**               new plugin-owned benchmark module
```

It rejects root-app/no-settings projects, both DSL files at the same path,
legacy `apply plugin`, convention/computed scripts, dynamic version catalog
expressions, flavors/fallbacks, paths outside the root, symlinks, marker
collisions, existing user benchmark modules, and malformed/partial setup.

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `mcp-server/src/performance/types.ts` | Normalized config, device, metric, artifact, plan, and session types |
| `mcp-server/src/performance/config.ts` | Schema parsing, canonical JSON, config loading, baseline keys |
| `mcp-server/src/performance/deviceQualification.ts` | Device snapshot parsing and physical-device policy evaluation |
| `mcp-server/src/performance/comparison.ts` | Compatible relative-threshold comparison and terminal classification |
| `mcp-server/src/performance/projectInspection.ts` | Read-only project/config/setup/lint inspection |
| `mcp-server/src/project/performanceGradle.ts` | Strict Gradle lexical inspection and no-follow file snapshots |
| `mcp-server/src/project/performanceSetupFs.ts` | Atomic identity-checked patch/write and ownership-safe rollback primitives |
| `mcp-server/src/performance/setupPlan.ts` | Setup plan, canonical digest, single-use expiring token store |
| `mcp-server/src/performance/setupTransaction.ts` | Token consumption, snapshot recheck, transaction, rollback |
| `mcp-server/src/performance/benchmark.ts` | Owned benchmark template, asset generation, task construction, result parsing |
| `mcp-server/src/performance/perfetto.ts` | Bounded Perfetto command/config/capture and metadata extraction |
| `mcp-server/src/performance/sessionArtifacts.ts` | External session directory, artifact manifest, redacted evidence, summary writing |
| `mcp-server/src/performance/session.ts` | Qualify → lint → benchmark/profile → optional trace → compare orchestration |
| `mcp-server/src/performance/baselineUpdate.ts` | Preview/token/confirmed config baseline update |
| `mcp-server/src/tools/performanceHandlers.ts` | Thin dependency-injectable MCP JSON handlers |
| `mcp-server/src/index.ts` | Six Zod schemas and 44-tool registration |
| `mcp-server/src/shared/result.ts` | Narrow performance/setup error classifications |
| `mcp-server/test/performance*.test.ts` | Unit, contract, safety, artifact, and orchestration coverage |
| `mcp-server/test/deviceQualification.test.ts` | Device policy and baseline-key tests |
| `mcp-server/test/perfetto.test.ts` | Bounded trace/capture tests |
| `mcp-server/scripts/performance-fixture-acceptance.mjs` | Explicit managed-AVD setup/fixture verification only |
| `mcp-server/scripts/performance-live-acceptance.mjs` | Explicit fixed-physical-device evidence verification |
| `skills/android-performance-audit/**` | Phase 3A orchestration skill and focused references |
| `docs/performance/2026-07-14-phase3a-acceptance.md` | Sanitized actual acceptance evidence record |
| `docs/performance/2026-07-14-phase3a-cognitive-debt.md` | Required decisions, tradeoffs, residual risks, and follow-up record |

## Task 1: Establish The Pure Performance Contract

**Files:**

- Create: `mcp-server/src/performance/types.ts`
- Create: `mcp-server/src/performance/config.ts`
- Create: `mcp-server/src/performance/comparison.ts`
- Create: `mcp-server/test/performanceConfig.test.ts`
- Create: `mcp-server/test/performanceComparison.test.ts`
- Modify: `mcp-server/src/shared/result.ts`
- Modify: `mcp-server/test/result.test.ts`

**Produces:** a JSON-only versioned config parser, canonical baseline key,
relative comparison semantics, and precise non-generic classifications such as
`PERFORMANCE_CONFIG_INVALID`, `PERFORMANCE_PROJECT_UNSUPPORTED`,
`PERFORMANCE_SETUP_CONFLICT`, `PERFORMANCE_CONFIRMATION_EXPIRED`, and
`PERFETTO_CAPTURE_FAILED`.

- [ ] **Step 1: Write the failing config and comparison contracts first.**

  Add fixtures covering schema version, duplicate scenario IDs, empty/invalid
  selector, coordinate-shaped action rejection, serial/raw-output rejection,
  policy attempts to weaken 80%/unlocked/physical/LIGHT defaults, deterministic
  canonical baseline-key ordering, relative equality/below/above thresholds,
  unstable/missing metrics, and a present incompatible baseline.

  Run:

  ```bash
  npm --prefix mcp-server test -- performanceConfig.test.ts performanceComparison.test.ts result.test.ts
  ```

  Expected: the new tests fail only because the performance modules do not yet
  exist; existing result tests remain green.

- [ ] **Step 2: Implement immutable normalized models and parser.**

  Parse JSON with Zod (or equivalent explicit checks) without adding a parser
  dependency. Canonicalize objects before hashing, validate every action, and
  export `loadPerformanceConfig`, `parsePerformanceConfig`, `baselineKeyId`,
  and `compareMeasurements`. Use a structured comparison result rather than a
  `Failure` for a normal regression.

- [ ] **Step 3: Preserve result-contract behavior.**

  Extend only the `ErrorClassification` union and result tests. Reuse `fail`,
  `ok`, `tail`, and `maskSecrets`; do not change generic behavior or tail
  length. Every new error needs actionable next steps.

- [ ] **Step 4: Verify the pure contract.**

  ```bash
  npm --prefix mcp-server test -- performanceConfig.test.ts performanceComparison.test.ts result.test.ts
  npm --prefix mcp-server run build
  ```

  Expected: all focused tests and TypeScript build pass with no public
  `any`/unsafe JSON escape hatch.

## Task 2: Add Explicit Device Qualification

**Files:**

- Create: `mcp-server/src/performance/deviceQualification.ts`
- Create: `mcp-server/test/deviceQualification.test.ts`
- Modify: `mcp-server/src/android/adb.ts` only if a narrowly reusable typed
  ADB helper is necessary

**Produces:** device snapshot collection, a serial-free fingerprint, and
strict policy qualification.

- [ ] **Step 1: Add failing pure and injected-command tests.**

  Cover missing device ID, emulator rejection, offline device, lock state,
  battery/charging policy, thermal `LIGHT` boundary, display mismatch,
  fingerprint/ABI mismatch, and no automatic selection from multiple devices.

- [ ] **Step 2: Implement collection and qualification.**

  Use explicit `adb -s <id>` calls and bounded `runCommand`/ADB primitives to
  capture `getprop`, battery, lock, thermal, density, size, and refresh data.
  Keep parsers injectable for tests. `qualifyDevice` must distinguish a
  measurement-blocking policy failure from a command failure and never store
  the serial in a baseline key.

- [ ] **Step 3: Verify.**

  ```bash
  npm --prefix mcp-server test -- deviceQualification.test.ts adb.test.ts
  npm --prefix mcp-server run build
  ```

## Task 3: Implement Read-Only Strict Project Inspection

**Files:**

- Create: `mcp-server/src/project/performanceGradle.ts`
- Create: `mcp-server/src/performance/projectInspection.ts`
- Create: `mcp-server/test/performanceInspection.test.ts`
- Create: `mcp-server/test/performanceGradle.test.ts`

**Produces:** read-only inspection statuses `recognized`, `needs_setup`,
`unsupported`, and `ownership_conflict`, including the exact compatibility row
or safe manual route.

- [ ] **Step 1: Write tests using local temporary KTS and Groovy projects.**

  Test the scaffold-shaped KTS/catalog/AGP 9.0.1 project, a direct Groovy
  plugin project, existing complete owned/recognized setup, malformed partial
  setup, user-owned module, legacy `apply plugin`, computed blocks, duplicate
  settings/build files, symlinks, unsupported AGP, root-app project, target
  outside root, and read-only invariance (`before` and `after` trees match).

- [ ] **Step 2: Implement a small brace/comment/string-aware scanner.**

  Locate exactly one named `plugins`/`dependencies` block only when static.
  Resolve AGP only through direct root plugin version or the strict scaffold
  catalog pattern. Do not use a broad regex to patch source. Snapshot files by
  `lstat`, reject symlinks at every path component, and record absolute path,
  kind, dev, ino, mode, size, sha256.

- [ ] **Step 3: Detect a complete chain conservatively.**

  A setup is recognized only when settings inclusion, `com.android.test`,
  Baseline Profile plugin, literal targetProjectPath, target app plugin, and
  `baselineProfile(project(...))` all agree. A partial chain is a conflict,
  never an invitation to rewrite user files.

- [ ] **Step 4: Verify inspection stays non-mutating.**

  ```bash
  npm --prefix mcp-server test -- performanceInspection.test.ts performanceGradle.test.ts gradle.test.ts
  npm --prefix mcp-server run build
  ```

## Task 4: Plan And Apply A Safe Benchmark Setup Transaction

**Files:**

- Create: `mcp-server/src/project/performanceSetupFs.ts`
- Create: `mcp-server/src/performance/setupPlan.ts`
- Create: `mcp-server/src/performance/setupTransaction.ts`
- Create: `mcp-server/test/performanceSetupPlan.test.ts`
- Create: `mcp-server/test/performanceSetupTransaction.test.ts`
- Create: `mcp-server/test/performanceSetupFs.test.ts`
- Modify: `mcp-server/test/scaffold.test.ts` only to prove the scaffold tuple
  reaches the supported compatibility row

**Produces:** a reviewed file-by-file setup plan and confirmation-gated
transaction that can add the safe benchmark fixture without overwriting
unrecognized source.

- [ ] **Step 1: Add failing plan/token tests.**

  Assert `plan_performance_setup` does no writes; returns a full path list,
  old/new content or bounded patch, reason, snapshot, plan digest, expiry, and
  single-use random token. Test wrong token, expired token, duplicate
  consumption, CWD/token binding mismatch, stale snapshot, malicious symlink,
  marker collision, pre-existing module/config, and no-user-consent behavior.

- [ ] **Step 2: Render the exact supported module.**

  For the proven fixture tuple generate an owned `:performance-benchmark`
  module using `com.android.test` and `androidx.baselineprofile` versionless
  plugins, literal `targetProjectPath`, a generic Java instrumentation harness,
  a generated asset hookup for config, a minimal manifest, and ownership
  markers. Patch only settings, root plugins, and selected target plugins /
  dependencies. Add `ProfileInstaller 1.4.1` to the target and insert literal
  `com.android.test` / Baseline Profile plugin declarations using Benchmark
  `1.5.0-alpha07`; do not modify `libs.versions.toml`.

- [ ] **Step 3: Implement atomic transaction semantics.**

  Store plans process-locally with canonical digest, `crypto.randomBytes`
  token material, TTL, and one-time consumption. Immediately before each write,
  re-open no-follow and recheck every snapshot. Stage new owned files, patch
  existing files through same-directory exclusive temps, and promote only once
  all preconditions hold. On failure, restore an existing file only if it still
  equals this transaction's postimage; delete a new path only when its identity
  matches the invocation journal. Preserve anything no longer provable and
  report a recovery action.

- [ ] **Step 4: Prove transactions are bounded.**

  ```bash
  npm --prefix mcp-server test -- performanceSetupPlan.test.ts performanceSetupTransaction.test.ts performanceSetupFs.test.ts scaffold.test.ts
  npm --prefix mcp-server run build
  ```

  Expected: all rejection paths leave the source tree byte-identical; accepted
  setup creates only the planned paths and can be inspected as recognized.

## Task 5: Build The Benchmark, Artifact, And Perfetto Primitives

> **Implementation amendment (2026-07-14):** Task 4 review established that
> Node/POSIX exposes no inode-conditional pathname replacement or deletion.
> The implementation must therefore return a reviewable `manual_required`
> preview for plans containing existing-file Gradle patches, and must make no
> automatic mutation for that case. It may safely apply only exclusive
> creations. Fixture acceptance must use a manually applied, independently
> reviewed fixture for build/session mechanics; it must not claim that the
> automatic patch transaction succeeded.
>
> The initial generated Java harness was also only an asset-read smoke test.
> This task expands `setupPlan.ts` and its tests in addition to the files below
> so generated source uses `MacrobenchmarkRule`/UI Automator and the reviewed
> configuration asset. An asset-read test alone is not performance evidence.
>
> `capture_perfetto_trace` gains required `cwd` despite the original input
> table omitting it. This lets the standalone operation reject an output path
> equal to or inside the project root, matching the all-tools source/output
> boundary.

**Files:**

- Create: `mcp-server/src/performance/benchmark.ts`
- Create: `mcp-server/src/performance/perfetto.ts`
- Create: `mcp-server/src/performance/sessionArtifacts.ts`
- Modify: `mcp-server/src/performance/setupPlan.ts`
- Create: `mcp-server/test/performanceBenchmark.test.ts`
- Create: `mcp-server/test/perfetto.test.ts`
- Create: `mcp-server/test/performanceSessionArtifacts.test.ts`
- Modify: `mcp-server/test/performanceSetupPlan.test.ts`

**Produces:** bounded Macrobenchmark/Baseline Profile task parsing, optional
Perfetto capture, and durable external session evidence.

- [ ] **Step 1: Test fixed template/task contracts.**

  Assert marker-owned generic Java source uses Macrobenchmark/UIAutomator and
  generated config assets rather than host-side ADB scenario emulation. Test
  gradle task construction, JUnit/Macrobenchmark/Profile parsing, malformed
  output behavior, and that a config edit is consumed through a build output
  rather than a source rewrite.

- [ ] **Step 2: Test Perfetto bounds and correlation.**

  Test duration clamping/rejection, category validation, explicit device args,
  remote temporary path uniqueness, output-dir-only `adb pull`, nonempty trace
  verification, metadata/session/device matching, and retained raw trace on
  parser failure. No test may depend on a connected device.

- [ ] **Step 3: Test artifacts before implementation.**

  Require an absolute external output directory, exclusive session directory,
  deterministic manifest, `performance-summary.json`, secret masking in every
  command tail, and partial-evidence retention. Reject paths inside/equal to
  the project root and existing nonempty output paths.

- [ ] **Step 4: Implement using existing primitives.**

  Reuse `runCommand`, `adb`, `prepareArtifact*`, atomic promotion, and result
  redaction. Perfetto invokes bounded `adb shell perfetto`, pulls only to the
  session directory, removes remote temporary files best-effort, and returns
  trace metadata/selected metrics—not automated cause claims.

- [ ] **Step 5: Verify.**

  ```bash
  npm --prefix mcp-server test -- performanceBenchmark.test.ts perfetto.test.ts performanceSessionArtifacts.test.ts artifact.test.ts command.test.ts
  npm --prefix mcp-server run build
  ```

## Task 6: Orchestrate Sessions And Controlled Baseline Updates

**Files:**

- Create: `mcp-server/src/performance/session.ts`
- Create: `mcp-server/src/performance/baselineUpdate.ts`
- Create: `mcp-server/test/performanceSession.test.ts`
- Create: `mcp-server/test/performanceBaselineUpdate.test.ts`

**Produces:** one durable status-bearing summary per session and a separate
confirmed baseline update path.

- [ ] **Step 1: Write all terminal-state tests first.**

  With injected clock/command/device/benchmark dependencies, prove policy and
  baseline-key mismatch produce `blocked`; command/build/trace failure produces
  `failed` while preserving evidence; missing/unstable metrics produce
  `inconclusive`; a compatible over-threshold metric produces `regressed`; and
  a compatible within-threshold run produces `passed`. Verify advisory lint
  warnings are recorded but do not suppress a valid measurement; a target or
  benchmark build failure is `failed`.

- [ ] **Step 2: Define session sequencing.**

  Implement `qualify → inspect config/setup → advisory lint → Macrobenchmark /
  Profile → optional per-scenario Perfetto → parse → compare → write summary`.
  Once a session directory is acquired, write exactly one sanitized
  `performance-summary.json` even for a terminal operational failure. Do not
  delete partial raw artifacts.

- [ ] **Step 3: Implement baseline preview/apply.**

  Read only a schema-valid summary from an external path. Reject non-`passed`,
  baseline-incompatible, malformed, unmeasured, or source-root summary input.
  Without a token return an exact config-only change preview and short-lived
  token; with it revalidate the config identity and update only the compatible
  aggregate baseline. Never normalize a regression by replacing its baseline.

- [ ] **Step 4: Verify.**

  ```bash
  npm --prefix mcp-server test -- performanceSession.test.ts performanceBaselineUpdate.test.ts performanceComparison.test.ts
  npm --prefix mcp-server run build
  ```

## Task 7: Expose The Six Typed MCP Tools

**Files:**

- Create: `mcp-server/src/tools/performanceHandlers.ts`
- Create: `mcp-server/test/performanceHandlers.test.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`
- Modify: `mcp-server/test/portingSkills.test.ts`

**Produces:** a 44-tool MCP server whose legacy tools do not change and whose
new tools use explicit schemas/inputs.

- [ ] **Step 1: Add handler contract tests.**

  Test JSON payload shape, dependency injection, no session-default fallback,
  required `cwd`/device/output inputs, strict token handling, and propagation
  of typed `blocked`/`failed` results without changing them to generic errors.

- [ ] **Step 2: Register exactly six Zod schemas.**

  Make `deviceId`, `cwd`, and `outputDir` required where specified; ensure
  `outputDir` validation happens again in the domain layer. Validate optional
  scenario IDs as nonblank unique strings, duration bounds, nonempty package,
  and token values. Route all handlers through `jsonText` and leave existing
  handler semantics intact.

- [ ] **Step 3: Update registry contracts, not deferred tools.**

  Change only the expected registry count/names from 38 to 44. Preserve every
  Phase 2.5 deferred-tool guard in `portingSkills.test.ts`; no old deferred
  name may become registered or documented as implemented.

- [ ] **Step 4: Verify.**

  ```bash
  npm --prefix mcp-server test -- performanceHandlers.test.ts smoke.test.ts portingSkills.test.ts
  npm --prefix mcp-server run build
  ```

## Task 8: Turn The Placeholder Into A Phase 3A Skill And Public Documentation

**Files:**

- Modify: `skills/android-performance-audit/SKILL.md`
- Create: `skills/android-performance-audit/references/configuration.md`
- Create: `skills/android-performance-audit/references/benchmark-setup.md`
- Create: `skills/android-performance-audit/references/device-qualification.md`
- Create: `skills/android-performance-audit/references/perfetto.md`
- Create: `skills/android-performance-audit/references/baselines.md`
- Create: `skills/android-performance-audit/references/failures-and-recovery.md`
- Create: `skills/android-performance-audit/references/verification.md`
- Modify: `README.md`
- Modify: `.codex-plugin/plugin.json`
- Modify: `.claude-plugin/plugin.json` only after checking it is plugin-owned
- Create: `mcp-server/test/performanceSkills.test.ts`

**Produces:** discoverable, conservative guidance matching the actual API.

- [ ] **Step 1: Write the public-claim tests.**

  Assert skill frontmatter, all reference links, only the six tool names,
  explicit setup consent, physical-only quantitative claim, AVD fixture-only
  warning, raw-vs-versioned artifact boundary, no automatic root-cause claim,
  no Phase 3B/Phase 2.5 claim, and README/manifest discovery language.

- [ ] **Step 2: Write the skill in workflow order.**

  Route users through inspect → selected-device qualification → plan → exact
  confirmation if needed → run/capture → compare → deliberate baseline update.
  Include hard stops for unsupported setup, emulator-based quantitative claims,
  user benchmark ownership, and incomplete evidence.

- [ ] **Step 3: Document all sharp edges.**

  References must explain JSON schema/selectors, recognized Gradle tuple and
  alpha dependency, token/identity/rollback protection, device policy, bounded
  Perfetto handoff, baseline review semantics, terminal status recovery, and
  static/fixture/physical verification distinction.

- [ ] **Step 4: Update discoverability only after tests prove wording.**

  Add conservative Macrobenchmark/Baseline Profile/Perfetto keywords and a
  cache-busted Codex manifest version. Do not promise automatic Gradle mutation
  or emulator performance gates. Preserve user-owned `.claude-plugin/` files
  unless the current manifest is clearly part of this plugin; if it is
  untracked/user-owned, report rather than edit it.

- [ ] **Step 5: Verify.**

  ```bash
  npm --prefix mcp-server test -- performanceSkills.test.ts portingSkills.test.ts
  python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
  ```

## Task 9: Add Explicit Fixture And Live Acceptance Runners

**Files:**

- Create: `mcp-server/scripts/performance-fixture-acceptance.mjs`
- Create: `mcp-server/scripts/performance-live-acceptance.mjs`
- Modify: `mcp-server/package.json`
- Create: `docs/performance/2026-07-14-phase3a-acceptance.md`

**Produces:** opt-in, sanitized acceptance evidence, outside normal Vitest.

- [ ] **Step 1: Build the fixture runner with hard inputs.**

  Require an explicit managed-AVD name and absolute external output path. Use
  a disposable Compose project created via the existing scaffold, then prove
  inspect → reviewed manual Gradle setup → configuration-only confirmed apply
  when applicable → build configuration → lint routing and source/write
  boundaries. It may run an AVD Macrobenchmark for mechanics
  but must mark results `fixture-only` and never compare/gate performance.

- [ ] **Step 2: Build the physical runner with hard inputs.**

  Require a pre-existing isolated acceptance project, explicit physical device
  ID, and external empty output directory. Refuse an emulator before source or
  output mutation. Produce Macrobenchmark/profile/trace/session-manifest
  checks and fail if evidence is missing, empty, non-compatible, or in-source.
  Do not auto-create/update a baseline; baseline update remains a separate
  confirmation.

- [ ] **Step 3: Add scripts without making them default CI.**

  Add `performance:fixture` and `performance:live` scripts that require their
  environment arguments. They must have safe usage/help output and no hidden
  device selection, deletes, wipes, installs outside the fixture, or network
  credentials.

- [ ] **Step 4: Create the acceptance record after actual runs.**

  Record sanitized commands, environment classifications, pass/fail status,
  exact artifact manifest locations, and missing external prerequisites. Never
  commit raw traces, benchmark JSON, device serials, or command tails.

## Task 10: Complete Verification, Review, And Cognitive-Debt Documentation

**Files:**

- Create: `docs/performance/2026-07-14-phase3a-cognitive-debt.md`
- Modify: `README.md` to link the completed acceptance and debt records
- Modify: `docs/superpowers/specs/2026-07-14-build-android-apps-phase3a-performance-design.md`
  only if evidence changes an explicit status statement

**Produces:** evidence-backed completion documentation that lets the next
maintainer understand decisions without rediscovering them.

- [ ] **Step 1: Run the complete static verification suite.**

  ```bash
  npm --prefix mcp-server test
  npm --prefix mcp-server run build
  python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
  git diff --check
  ```

  Expected: all tests pass, TypeScript and plugin validation exit 0, and
  whitespace check prints nothing.

- [ ] **Step 2: Refresh non-destructive Phase 1/2 evidence.**

  First inspect current devices/AVDs safely; then run the documented Phase 1/2
  non-destructive smoke only against an explicitly selected target. Do not
  wipe an AVD or mutate a user project. Record the actual results and preserve
  the previously audited Phase 1 contract debt rather than relabeling it
  resolved.

- [ ] **Step 3: Run available fixture and physical acceptance.**

  Run the fixture script when its explicit AVD prerequisite exists. Run the
  live script only with a selected physical device satisfying the policy. If
  no physical device exists, do not fabricate a pass: document the exact
  missing prerequisite and continue all static/fixture verification.

- [ ] **Step 4: Obtain independent code review.**

  Invoke `superpowers:requesting-code-review` and dispatch a fresh read-only
  reviewer over the full diff. Require explicit inspection of token entropy and
  reuse, no-write-before-consent, no-follow/identity/rollback boundaries,
  external artifact containment, device/no-emulator policy, status semantics,
  backwards-compatible 44-tool registry, and documentation truthfulness.
  Reproduce every Critical or Important finding with a test before changing
  production code, then rerun the affected verification.

- [ ] **Step 5: Write the cognitive-debt record last.**

  The document must have substantive sections for: delivered changes; decision
  table with alternatives/reasons; the Benchmark alpha vs AGP 9 tradeoff;
  narrow Gradle-layout tradeoff; physical-device and baseline limitations;
  output/config privacy boundaries; residual risks; verification evidence and
  artifact locations; Phase 1 historical contract debt; explicit Phase 3B and
  Phase 4 non-goals; and concrete follow-up triggers. It must distinguish
  verified facts from assumptions and link the acceptance record. It cannot
  claim live success if physical-device evidence was unavailable.

- [ ] **Step 6: Commit intentionally.**

  Stage only implementation, tests, skills, documentation, and manifest files
  attributable to Phase 3A. Do not stage `.claude-plugin/` or `.codex/` unless
  ownership was independently established. Commit in logical reviewed chunks,
  then run a final `git status --short` and report untracked user files as
  preserved.

## Plan Review Checklist

- [ ] The plan covers exactly six new MCP tools and preserves deferred-tool
  guards.
- [ ] Every project mutation has a consent, identity, ownership, and rollback
  story.
- [ ] Every terminal session status and missing-vs-incompatible baseline state
  has a deterministic test.
- [ ] The only supported automatic Gradle tuple is explicit and fixture-proven;
  the alpha dependency and no-`newDsl` choice are documented.
- [ ] Documentation describes the same boundaries tested by the MCP contract.
- [ ] The final cognitive-debt record is postponed until evidence exists and
  cannot conceal missing live-device acceptance.
