# Build Android Apps Porting Ready Implementation Plan

> **Status: Superseded on 2026-07-11.** Tasks 6 through 14 must not be
> executed. Continue with
> `docs/superpowers/plans/2026-07-11-build-android-apps-lean-porting-core.md`.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `build-android-apps` into a verified native iOS-to-Android porting plugin that can scaffold a Jetpack Compose target, own an emulator/build/runtime loop, automate fresh UI state, compare visual evidence, and guide conditional Liquid Glass and Media3 translations.

**Architecture:** Keep the existing Gradle, ADB, UIAutomator, logcat, screenshot, and browser-mirror surfaces backward compatible. Add focused TypeScript modules behind thin MCP handlers, keep process-scoped session and ownership state in explicit stores, and make every generated or captured artifact overwrite-safe. Coordinate source evidence with Build iOS Apps when available; the Android plugin owns only Compose target generation, Android runtime behavior, and parity evidence.

**Tech Stack:** Node.js 20+, TypeScript 5.5, Vitest 2.1, MCP TypeScript SDK 1.29, Zod 3.25, Android SDK/ADB/emulator, JDK 17, Gradle 9.1.0, Android Gradle Plugin 9.0.1 with built-in Kotlin 2.2.10, Jetpack Compose BOM 2026.04.01, AndroidX min SDK 23, compile SDK 36.1, target SDK 36, Media3 1.10.1, `pngjs` 7.0.0, `pixelmatch` 7.2.0, and `ssim.js` 3.5.0.

**Approval:** Approved by the user on 2026-07-10. Execution starts without another design-review checkpoint.

## Global Constraints

- Approved design spec: `docs/superpowers/specs/2026-07-10-build-android-apps-porting-ready-design.md`.
- Use `superpowers:test-driven-development` before each production-code task and `superpowers:verification-before-completion` before every completion claim.
- Use `superpowers:writing-skills` for Tasks 11 and 12 and `plugin-creator` for Task 14.
- Preserve all 28 existing MCP tool names and input contracts.
- Keep `frontend2/AND` untouched; use only an isolated generated fixture for live acceptance.
- Keep source-side Xcode, iOS Simulator, and SwiftUI preview work in Build iOS Apps. Accept supplied screenshots and source files when that plugin is unavailable.
- Match app-owned appearance and experience while preserving Android lifecycle, back, insets, accessibility, permissions, authentication surfaces, and media behavior.
- Activate Liquid Glass guidance only when source evidence uses it or the user explicitly requests it.
- Never copy Apple frameworks, SF Symbols, Apple fonts, or restricted design assets.
- Do not silently select among multiple devices or AVDs.
- Do not overwrite a non-empty scaffold destination or an existing artifact.
- Do not wipe an emulator, clear app data, or uninstall an app without explicit intent. `wipe_emulator` requires the exact confirmation string `WIPE:<avdName>`.
- Treat a threshold miss in a valid screenshot comparison or test run as `ok: true, passed: false`; reserve structured failures for operational errors.
- Static tests must run without an Android SDK, device, emulator, network connection, or Android project.
- Full Perfetto/Macrobenchmark/Baseline Profile/JankStats, heap analysis, JDWP, signed AAB/Play publishing, App Actions/widgets, WebRTC/camera/microphone, billing, cross-platform runtimes, and high-frame-rate browser streaming remain out of scope.

---

## Delivery Map

The implementation creates these focused ownership boundaries:

| Path | Responsibility |
| --- | --- |
| `mcp-server/src/shared/artifact.ts` | Exclusive artifact files/directories, temporary paths, atomic promotion, cleanup |
| `mcp-server/src/environment/androidDoctor.ts` | PATH/asdf-aware Java, Gradle, Android Studio, SDK, package, and license diagnostics |
| `mcp-server/src/session/defaults.ts` | Validated process-scoped project/device defaults and explicit resolution |
| `mcp-server/src/project/scaffold.ts` | Transactional Compose project generation and Gradle wrapper creation |
| `mcp-server/src/android/avd.ts` | AVD definition discovery and metadata parsing without process ownership |
| `mcp-server/src/android/emulator.ts` | AVD discovery, emulator ownership, boot readiness, stop, and confirmed wipe |
| `mcp-server/src/android/appLifecycle.ts` | Atomic build/install/launch and foreground proof, stop, relaunch |
| `mcp-server/src/android/runtimeUi.ts` | Fresh snapshots, snapshot-scoped refs, waits, and ref-based actions |
| `mcp-server/src/visual/png.ts` | PNG decode/encode, crop/resize, masks, nonblank checks, overlays |
| `mcp-server/src/visual/compare.ts` | Metadata validation, pixel/SSIM metrics, durable comparison artifacts |
| `mcp-server/src/android/screenrecord.ts` | Bounded `screenrecord`, pull, and remote cleanup |
| `mcp-server/src/project/androidTests.ts` | Targeted Gradle test selection and JUnit result normalization |
| `mcp-server/src/tools/handlers.ts` | Thin JSON-text adapters only |
| `mcp-server/src/index.ts` | Zod schemas and registration for the final 49-tool surface |

## Locked Public Contracts

Use these names unchanged across tasks:

```typescript
export interface SessionDefaults {
  cwd?: string;
  module?: string;
  variant: string;
  applicationId?: string;
  deviceId?: string;
  avdName?: string;
  outputDir?: string;
}

export interface UiSnapshot {
  snapshotId: string;
  deviceId: string;
  capturedAt: string;
  fingerprint: string;
  nodes: UiSnapshotNode[];
}

export interface UiSnapshotNode extends UiNode {
  ref: string;
}

export interface ScreenshotMetadata {
  stateId: string;
  viewport: { width: number; height: number };
  orientation: 'portrait' | 'landscape';
  locale: string;
  theme: 'light' | 'dark';
  fontScale: number;
  contentRect?: { x: number; y: number; width: number; height: number };
}

export interface NormalizedMask {
  x: number;
  y: number;
  width: number;
  height: number;
  reason: string;
}
```

### Task 1: Baseline, Failure Taxonomy, And Artifact Safety

**Files:**
- Create: `mcp-server/src/shared/artifact.ts`
- Create: `mcp-server/test/artifact.test.ts`
- Modify: `mcp-server/src/shared/result.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/test/result.test.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: existing `Failure`, `fail`, `ok`, and handler artifact behavior.
- Produces: `prepareArtifactFile(command, outputPath)`, `prepareArtifactDirectory(command, outputDir)`, `temporarySibling(path)`, `promoteArtifact(command, temporaryPath, outputPath)`, `writeTextArtifact(command, outputPath, content)`, and `removeArtifactBestEffort(path)`.

- [ ] **Step 1: Record the clean baseline**

Run:

```bash
npm --prefix mcp-server test
npm --prefix mcp-server run build
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git status --short
```

Expected: 86 tests pass, TypeScript exits 0, plugin validation passes, and only `.codex/` is untracked.

- [ ] **Step 2: Add failing taxonomy and artifact tests**

Add assertions for the new classifications and exclusive writes:

```typescript
expect(fail('UI_REFERENCE_STALE', 'tap ui ref', null, '', 'stale').classification)
  .toBe('UI_REFERENCE_STALE');
expect(prepareArtifactFile('compare screenshots', existingPath)).toMatchObject({
  ok: false,
  classification: 'ARTIFACT_EXISTS'
});
expect(prepareArtifactDirectory('compare screenshots', nonEmptyDirectory)).toMatchObject({
  ok: false,
  classification: 'ARTIFACT_EXISTS'
});
```

Run: `npm --prefix mcp-server test -- result.test.ts artifact.test.ts smoke.test.ts`

Expected: FAIL because `artifact.ts` and the new classifications do not exist.

- [ ] **Step 3: Extend the exact failure union**

Keep every existing value and append:

```typescript
  | 'ENVIRONMENT_INVALID'
  | 'SESSION_INVALID'
  | 'SCAFFOLD_DESTINATION_NOT_EMPTY'
  | 'AVD_NOT_FOUND'
  | 'EMULATOR_BOOT_FAILED'
  | 'EMULATOR_NOT_OWNED'
  | 'DESTRUCTIVE_CONFIRMATION_REQUIRED'
  | 'APP_FOREGROUND_NOT_CONFIRMED'
  | 'UI_REFERENCE_STALE'
  | 'SCREENSHOT_METADATA_MISMATCH'
  | 'SCREENSHOT_COMPARISON_FAILED'
  | 'SCREEN_RECORDING_FAILED'
  | 'ANDROID_TEST_RESULT_UNAVAILABLE'
  | 'ARTIFACT_EXISTS';
```

- [ ] **Step 4: Extract artifact operations without changing old handlers**

Move the private artifact path logic from `handlers.ts` into `artifact.ts`. Export exactly:

```typescript
export function prepareArtifactFile(command: string, outputPath: string): Success<{ path: string }> | Failure;
export function prepareArtifactDirectory(command: string, outputDir: string): Success<{ path: string }> | Failure;
export function temporarySibling(path: string): string;
export function promoteArtifact(
  command: string,
  temporaryPath: string,
  outputPath: string
): Success<{ path: string }> | Failure;
export function writeTextArtifact(
  command: string,
  outputPath: string,
  content: string
): Success<{ path: string }> | Failure;
export function removeArtifactBestEffort(path: string): void;
```

`prepareArtifactDirectory` may create a missing directory but must reject an existing non-empty one. `promoteArtifact` uses exclusive copy/rename semantics and always removes its temporary source. Update screenshot, hierarchy, and logcat handlers to use these exports with no MCP contract change.

- [ ] **Step 5: Verify backward compatibility**

Run:

```bash
npm --prefix mcp-server test -- result.test.ts artifact.test.ts smoke.test.ts
npm --prefix mcp-server run build
```

Expected: all selected tests pass and TypeScript exits 0.

- [ ] **Step 6: Commit**

```bash
git add mcp-server/src/shared mcp-server/src/tools/handlers.ts mcp-server/test/artifact.test.ts mcp-server/test/result.test.ts mcp-server/test/smoke.test.ts
git commit -m "refactor: centralize artifact safety contracts"
```

### Task 2: Android Environment Doctor

**Files:**
- Create: `mcp-server/src/environment/androidDoctor.ts`
- Create: `mcp-server/test/androidDoctor.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: `runCommand`, `ok`, `fail`, host environment variables, and filesystem probes.
- Produces: `runAndroidDoctor(input?, deps?)` and MCP tool `android_doctor`.

- [ ] **Step 1: Write deterministic discovery tests**

Define these exact contracts in the test:

```typescript
type DoctorStatus = 'pass' | 'warn' | 'fail';

export interface DoctorCheck {
  id: 'java' | 'gradle' | 'androidStudio' | 'sdkRoot' | 'adb' | 'emulator' |
    'sdkmanager' | 'avdmanager' | 'platform' | 'buildTools' | 'licenses';
  status: DoctorStatus;
  detail: string;
  path?: string;
  version?: string;
  nextAction?: string;
}
```

Cover these fixtures: PATH points to asdf shims; `ANDROID_HOME` wins over standard paths; `~/Library/Android/sdk` is the macOS fallback; Homebrew Android Studio at `/Applications/Android Studio.app` does not imply that an SDK exists; missing Gradle makes `healthy` false; missing Android Studio is only a warning; installed-package metadata reports Android SDK Platform 36.1; build-tools 36.0.0 and accepted license hashes pass.

Run: `npm --prefix mcp-server test -- androidDoctor.test.ts`

Expected: FAIL because `runAndroidDoctor` is missing.

- [ ] **Step 2: Implement PATH/asdf-first discovery**

Export:

```typescript
export interface AndroidDoctorInput {
  sdkRoot?: string;
}

export interface AndroidDoctorDependencies {
  env: NodeJS.ProcessEnv;
  homeDir: string;
  pathExists(path: string): boolean;
  readDirectory(path: string): string[];
  readText(path: string): string;
  run: typeof runCommand;
}

export interface AndroidDoctorReport {
  healthy: boolean;
  sdkRoot: string | null;
  checks: DoctorCheck[];
  required: {
    java: '17';
    gradle: '9.1.0';
    compileSdk: '36.1';
    buildTools: '36.0.0';
  };
}

export type AndroidDoctorResult = Success<{ report: AndroidDoctorReport }> | Failure;

export function runAndroidDoctor(
  input?: AndroidDoctorInput,
  dependencies?: AndroidDoctorDependencies
): Promise<AndroidDoctorResult>;
```

Resolve executables with the inherited PATH first so asdf shims work naturally. Probe `JAVA_HOME`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `~/Library/Android/sdk`, Android Studio, `/opt/homebrew/bin`, and `/usr/local/bin` without modifying shell startup files. Return `ok({ report })` even when `report.healthy` is false; reserve `ENVIRONMENT_INVALID` for malformed explicit input or an internal probe failure.

- [ ] **Step 3: Register `android_doctor`**

Use this schema:

```typescript
inputSchema: { sdkRoot: z.string().optional() }
```

The handler returns every check and one concrete remediation per failed required check. The smoke test must expect 29 registered tools.

- [ ] **Step 4: Verify and commit**

```bash
npm --prefix mcp-server test -- androidDoctor.test.ts smoke.test.ts
npm --prefix mcp-server run build
git add mcp-server/src/environment mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/androidDoctor.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: add android environment doctor"
```

Expected: selected tests pass, build exits 0, and the commit is created.

### Task 3: Validated Session Defaults

**Files:**
- Create: `mcp-server/src/android/avd.ts`
- Create: `mcp-server/src/session/defaults.ts`
- Create: `mcp-server/test/avd.test.ts`
- Create: `mcp-server/test/sessionDefaults.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: `detectProject`, existing ADB device listing, SDK root discovery, and command execution.
- Produces: `AvdInfo`, `listAvds()`, `createSessionDefaultsStore()`, `validateSessionDefaults()`, `resolveSessionDefaults()`, and MCP tools `set_session_defaults`, `get_session_defaults`, `clear_session_defaults`.

- [ ] **Step 1: Write store and validation tests**

Cover: `emulator -list-avds` names are sorted and metadata comes from each AVD `.ini` and `config.ini`; default variant is `debug`; setting a nested project resolves its Gradle root; an unknown module fails with `SESSION_INVALID`; offline or ambiguous devices fail; unknown AVD fails; relative output directories resolve under the Gradle root; clear returns the prior value and leaves no state; explicit per-tool fields override stored fields without mutating the store.

Use this executable assertion:

```typescript
const store = createSessionDefaultsStore();
store.replace({ cwd: '/repo', module: 'app', variant: 'debug', deviceId: 'emulator-5554' });
expect(resolveSessionDefaults(store.get(), { variant: 'release' })).toEqual({
  cwd: '/repo',
  module: 'app',
  variant: 'release',
  deviceId: 'emulator-5554'
});
expect(store.get()?.variant).toBe('debug');
```

Run: `npm --prefix mcp-server test -- sessionDefaults.test.ts`

Expected: FAIL because the store does not exist.

- [ ] **Step 2: Implement one process-scoped store**

Export exactly:

```typescript
export interface SessionDefaultsStore {
  get(): SessionDefaults | null;
  replace(value: SessionDefaults): SessionDefaults;
  clear(): SessionDefaults | null;
}

export interface AvdInfo {
  name: string;
  path: string | null;
  target: string | null;
  apiLevel: number | null;
  abi: string | null;
  device: string | null;
}

export interface AvdDiscoveryDependencies {
  env: NodeJS.ProcessEnv;
  homeDir: string;
  pathExists(path: string): boolean;
  readText(path: string): string;
  run: typeof runCommand;
}

export function listAvds(
  dependencies?: AvdDiscoveryDependencies
): Promise<Success<{ avds: AvdInfo[] }> | Failure>;

export interface SessionValidationDependencies {
  detectProject: typeof detectProject;
  listDevices(): Promise<AdbDevice[]>;
  listAvds(): Promise<Success<{ avds: AvdInfo[] }> | Failure>;
}

export function createSessionDefaultsStore(): SessionDefaultsStore;
export async function validateSessionDefaults(
  input: Partial<SessionDefaults>,
  dependencies: SessionValidationDependencies
): Promise<Success<{ defaults: SessionDefaults }> | Failure>;
export function resolveSessionDefaults(
  stored: SessionDefaults | null,
  explicit: Partial<SessionDefaults>
): SessionDefaults;
```

Keep one store instance in `handlers.ts`. Validation must not boot an emulator, create directories, or alter a project.

- [ ] **Step 3: Register all three tools**

`set_session_defaults` accepts optional `cwd`, `module`, `variant`, `applicationId`, `deviceId`, `avdName`, and `outputDir`. `get_session_defaults` and `clear_session_defaults` have empty schemas. The smoke test must expect 32 tools.

- [ ] **Step 4: Verify and commit**

```bash
npm --prefix mcp-server test -- avd.test.ts sessionDefaults.test.ts smoke.test.ts
npm --prefix mcp-server run build
git add mcp-server/src/android/avd.ts mcp-server/src/session mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/avd.test.ts mcp-server/test/sessionDefaults.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: add validated android session defaults"
```

Expected: all selected tests pass.

### Task 4: Transactional Compose Project Scaffold

**Files:**
- Create: `mcp-server/src/project/scaffold.ts`
- Create: `mcp-server/test/scaffold.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: `runCommand`, artifact safety, and Gradle available through PATH/asdf.
- Produces: `scaffoldComposeApp(input, run?)` and MCP tool `scaffold_compose_app`.

- [ ] **Step 1: Write destination and generated-structure tests**

Use this input and expected locked versions:

```typescript
const input = {
  destination: resolve(tempDir, 'PortFixture'),
  projectName: 'PortFixture',
  applicationId: 'com.example.portfixture',
  packageName: 'com.example.portfixture'
};

expect(result).toMatchObject({
  ok: true,
  versions: {
    gradle: '9.1.0',
    agp: '9.0.1',
    kotlin: '2.2.10',
    composeBom: '2026.04.01',
    media3: '1.10.1',
    compileSdk: '36.1',
    targetSdk: 36,
    minSdk: 23,
    jdk: 17
  }
});
```

Assert that a non-empty destination returns `SCAFFOLD_DESTINATION_NOT_EMPTY` before invoking Gradle, an empty destination succeeds, invalid Gradle/package identifiers fail without writes, wrapper failure removes the staging directory, and these files are returned in sorted order:

```text
.gitignore
app/build.gradle.kts
app/src/androidTest/java/com/example/portfixture/PortFixtureInstrumentedTest.kt
app/src/main/AndroidManifest.xml
app/src/main/java/com/example/portfixture/MainActivity.kt
app/src/main/java/com/example/portfixture/ui/theme/Theme.kt
app/src/main/res/values/strings.xml
app/src/main/res/values/themes.xml
app/src/test/java/com/example/portfixture/PortFixtureUnitTest.kt
build.gradle.kts
gradle.properties
gradle/libs.versions.toml
gradle/wrapper/gradle-wrapper.jar
gradle/wrapper/gradle-wrapper.properties
gradlew
gradlew.bat
settings.gradle.kts
```

Run: `npm --prefix mcp-server test -- scaffold.test.ts`

Expected: FAIL because `scaffoldComposeApp` is missing.

- [ ] **Step 2: Implement a staged generator**

Define:

```typescript
export interface ScaffoldComposeAppInput {
  destination: string;
  projectName: string;
  applicationId: string;
  packageName?: string;
}

export interface ScaffoldVersions {
  gradle: '9.1.0';
  agp: '9.0.1';
  kotlin: '2.2.10';
  composeBom: '2026.04.01';
  media3: '1.10.1';
  compileSdk: '36.1';
  targetSdk: 36;
  minSdk: 23;
  jdk: 17;
}

export type ScaffoldCommandRunner = typeof runCommand;

export function scaffoldComposeApp(
  input: ScaffoldComposeAppInput,
  run?: ScaffoldCommandRunner
): Promise<Success<{ destination: string; files: string[]; versions: ScaffoldVersions }> | Failure>;
```

Generate in a sibling staging directory, run `gradle wrapper --gradle-version 9.1.0 --distribution-type bin` there, verify the complete file set, then atomically promote it. Never call Gradle after detecting destination content.

- [ ] **Step 3: Lock the Gradle and catalog content**

The catalog must contain these exact version coordinates and no `org.jetbrains.kotlin.android` plugin:

```toml
[versions]
agp = "9.0.1"
kotlin = "2.2.10"
compose-bom = "2026.04.01"
activity-compose = "1.12.4"
lifecycle = "2.10.0"
navigation-compose = "2.9.8"
media3 = "1.10.1"
junit4 = "4.13.2"
androidx-junit = "1.3.0"
espresso = "3.7.0"

[plugins]
android-application = { id = "com.android.application", version.ref = "agp" }
compose-compiler = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }
```

`app/build.gradle.kts` must apply those two plugins, use the AGP 9 compile SDK minor API DSL, set min 23 and target 36, enable Compose, compile Java 17, and add Compose BOM, Material 3, Foundation, Activity Compose, lifecycle runtime/viewmodel Compose, Navigation Compose, Media3 ExoPlayer/UI Compose, JUnit, AndroidX JUnit, Espresso, and Compose UI test dependencies.

- [ ] **Step 4: Generate a deterministic acceptance screen**

`MainActivity.kt` must expose semantics-backed controls and stable state:

```kotlin
@Composable
fun PortFixtureApp() {
    var name by rememberSaveable { mutableStateOf("") }
    var advanced by rememberSaveable { mutableStateOf(false) }
    MaterialTheme {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .semantics { testTagsAsResourceId = true }
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text("Port Fixture", modifier = Modifier.testTag("title"))
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text("Name") },
                modifier = Modifier.testTag("name_input")
            )
            Button(
                onClick = { advanced = true },
                modifier = Modifier.testTag("advance_button")
            ) { Text("Advance") }
            Text(if (advanced) "Advanced" else "Ready", Modifier.testTag("status"))
            Surface(Modifier.fillMaxWidth().height(160.dp).testTag("media_fixture")) {
                Box(contentAlignment = Alignment.Center) { Text("Media fixture") }
            }
            Surface(
                modifier = Modifier.fillMaxWidth().testTag("glass_fallback"),
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.88f),
                tonalElevation = 6.dp
            ) { Text("Glass fallback", Modifier.padding(20.dp)) }
        }
    }
}
```

Generate one passing local unit test and one Compose instrumentation test that finds `title`, enters `Codex` in `name_input`, taps `advance_button`, and asserts `Advanced` exists.

- [ ] **Step 5: Register and verify**

Register `scaffold_compose_app` with required `destination`, `projectName`, `applicationId`, and optional `packageName`. The smoke test must expect 33 tools.

Run:

```bash
npm --prefix mcp-server test -- scaffold.test.ts smoke.test.ts
npm --prefix mcp-server run build
```

Expected: selected tests pass and build exits 0.

- [ ] **Step 6: Commit**

```bash
git add mcp-server/src/project/scaffold.ts mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/scaffold.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: scaffold native compose applications"
```

### Task 5: Owned AVD And Emulator Lifecycle

**Files:**
- Create: `mcp-server/src/android/emulator.ts`
- Create: `mcp-server/test/emulator.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: Android SDK resolution, `AvdInfo` and `listAvds` from Task 3, `adb`, `runCommand`, child-process spawn, and session `avdName`.
- Produces: `ensureEmulator`, `getEmulatorStatus`, `stopEmulator`, `wipeEmulator`, `resetEmulatorSessionsForTests`, and five MCP tools including `list_avds`.

- [ ] **Step 1: Write parser, readiness, and ownership tests**

Cover exact cases: consume the sorted AVD definitions from Task 3; reject zero or multiple implicit AVD choices; reuse a matching ready emulator; boot a stopped AVD; wait for `sys.boot_completed=1`, `pm path android`, and `dumpsys window` showing an unlocked interactive state; timeout kills only the spawned child; stopping an external emulator returns `EMULATOR_NOT_OWNED`; confirmation mismatch returns `DESTRUCTIVE_CONFIRMATION_REQUIRED` before spawn.

Run: `npm --prefix mcp-server test -- emulator.test.ts`

Expected: FAIL because `emulator.ts` is missing.

- [ ] **Step 2: Implement the public types and ownership map**

```typescript
export interface EmulatorStatus {
  avdName: string;
  deviceId: string | null;
  state: 'stopped' | 'starting' | 'offline' | 'ready';
  owned: boolean;
  pid: number | null;
  bootCompleted: boolean;
  packageManagerReady: boolean;
  unlocked: boolean;
}

export interface EnsureEmulatorInput {
  avdName: string;
  headless?: boolean;
  coldBoot?: boolean;
  timeoutMs?: number;
}

export interface StopEmulatorInput {
  avdName: string;
}

export interface WipeEmulatorInput {
  avdName: string;
  confirmation: string;
  headless?: boolean;
  timeoutMs?: number;
}
```

Start with `emulator -avd <name> -no-snapshot-save`, add `-no-window -no-audio` only for `headless`, and add `-no-snapshot-load` only for `coldBoot`. Discover the serial by matching `adb -s <serial> emu avd name`. Store child ownership by AVD name and serial.

- [ ] **Step 3: Implement explicit wipe safety**

`wipeEmulator({ avdName, confirmation })` accepts only `confirmation === "WIPE:${avdName}"`, requires the AVD to be stopped, starts with `-wipe-data -no-snapshot-save`, waits for the same readiness predicates, and marks the new emulator as plugin-owned.

- [ ] **Step 4: Register five tools**

Register `list_avds`, `ensure_emulator`, `get_emulator_status`, `stop_emulator`, and `wipe_emulator`. `ensure_emulator` and `wipe_emulator` require `avdName`; `stop_emulator` cannot override ownership. The smoke test must expect 38 tools.

- [ ] **Step 5: Verify and commit**

```bash
npm --prefix mcp-server test -- emulator.test.ts smoke.test.ts
npm --prefix mcp-server run build
git add mcp-server/src/android/emulator.ts mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/emulator.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: manage owned android emulators"
```

Expected: selected tests pass.

### Task 6: Atomic Build, Install, Launch, Stop, And Relaunch

**Files:**
- Create: `mcp-server/src/android/appLifecycle.ts`
- Create: `mcp-server/test/appLifecycle.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: session resolution, `detectProject`, `gradleTaskForModule`, `findApks`, `runCommand`, and `adb`.
- Produces: `buildInstallLaunch`, `stopApp`, `relaunchApp`, foreground parsers, and three MCP tools.

- [ ] **Step 1: Write staged failure and foreground tests**

Cover: explicit input beats defaults; variant `freeDebug` maps to `assembleFreeDebug`; build failure stops before APK search; no or ambiguous APK fails; universal APK wins only when exactly one `universal` candidate exists; install failure prevents launch; launch uses explicit activity or launcher monkey; `pidof` plus `mResumedActivity`/`topResumedActivity` must both identify the expected package; relaunch never calls `pm clear` or uninstall.

Use this result shape:

```typescript
expect(result).toMatchObject({
  ok: true,
  packageName: 'com.example.portfixture',
  deviceId: 'emulator-5554',
  apkPath: '/repo/app/build/outputs/apk/debug/app-debug.apk',
  foreground: true,
  stages: [
    { name: 'build', ok: true },
    { name: 'install', ok: true },
    { name: 'launch', ok: true },
    { name: 'foreground', ok: true }
  ]
});
```

Run: `npm --prefix mcp-server test -- appLifecycle.test.ts`

Expected: FAIL because the lifecycle module is missing.

- [ ] **Step 2: Implement exact inputs**

```typescript
export interface AppTargetInput {
  cwd?: string;
  module?: string;
  variant?: string;
  applicationId?: string;
  deviceId?: string;
  activity?: string;
}

export interface LifecycleStage {
  name: 'build' | 'install' | 'stop' | 'launch' | 'foreground';
  ok: boolean;
  command: string;
  artifactPath?: string;
}
```

Poll foreground proof for at most 15 seconds at 500 ms intervals. Return `APP_FOREGROUND_NOT_CONFIRMED` with the final `pidof` and `dumpsys activity activities` tails if proof never converges.

- [ ] **Step 3: Register three compound tools**

Register `build_install_launch`, `stop_app`, and `relaunch_app` with optional session-backed target fields. The smoke test must expect 41 tools.

- [ ] **Step 4: Verify and commit**

```bash
npm --prefix mcp-server test -- appLifecycle.test.ts smoke.test.ts
npm --prefix mcp-server run build
git add mcp-server/src/android/appLifecycle.ts mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/appLifecycle.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: add atomic android app lifecycle"
```

Expected: selected tests pass.

### Task 7: Fresh Runtime UI Snapshots, Waits, And References

**Files:**
- Create: `mcp-server/src/android/runtimeUi.ts`
- Create: `mcp-server/test/runtimeUi.test.ts`
- Modify: `mcp-server/src/android/ui.ts`
- Modify: `mcp-server/test/ui.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: `adb`, expanded `UiNode`, SHA-256 from `node:crypto`, and session device defaults.
- Produces: `snapshotUi`, `waitForUi`, `tapUiRef`, `typeTextUiRef`, `swipeUiRef`, `resetUiSnapshotsForTests`, and five MCP tools.

- [ ] **Step 1: Expand parser tests**

Add XML attributes and assert all booleans parse strictly from `"true"`:

```typescript
expect(parseUiHierarchy(xml)[0]).toMatchObject({
  enabled: true,
  focused: false,
  selected: true,
  checked: false,
  checkable: true,
  clickable: true,
  scrollable: false,
  longClickable: false
});
```

Run: `npm --prefix mcp-server test -- ui.test.ts`

Expected: FAIL because the fields are not on `UiNode`.

- [ ] **Step 2: Write snapshot/reference tests**

Cover: monotonically unique snapshot IDs; refs formatted `<snapshotId>:<nodeIndex>`; deterministic SHA-256 fingerprint from normalized node data; a fresh action-time hierarchy mismatch returns `UI_REFERENCE_STALE`; a successful action invalidates the snapshot; missing refs return `UI_ELEMENT_NOT_FOUND`; `exists`, `gone`, `enabled`, `focused`, exact `text`, and two-consecutive-fingerprint `settled` waits; timeout returns `COMMAND_TIMEOUT` with the last snapshot.

Run: `npm --prefix mcp-server test -- runtimeUi.test.ts`

Expected: FAIL because runtime snapshots do not exist.

- [ ] **Step 3: Implement fresh capture and ref validation**

```typescript
export type WaitPredicate = 'exists' | 'gone' | 'enabled' | 'focused' | 'text' | 'settled';

export interface SnapshotUiInput {
  deviceId: string;
}

export interface WaitForUiInput {
  deviceId: string;
  predicate: WaitPredicate;
  query?: UiQuery;
  expectedText?: string;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export interface UiRefInput {
  deviceId: string;
  ref: string;
}

export interface TypeTextUiRefInput extends UiRefInput {
  text: string;
}

export interface SwipeUiRefInput extends UiRefInput {
  direction: 'up' | 'down' | 'left' | 'right';
  distanceRatio?: number;
  durationMs?: number;
}
```

Every snapshot performs a new UIAutomator dump and stores only the latest snapshot per device. Before a ref action, capture again and compare its fingerprint with the ref snapshot; never act when they differ. `typeTextUiRef` taps the node center then uses ADB input text with spaces encoded as `%s`. `swipeUiRef` derives start/end points inside the referenced bounds from `up`, `down`, `left`, or `right` plus a clamped distance ratio from 0.1 through 0.9.

- [ ] **Step 4: Register five tools**

Register `snapshot_ui`, `wait_for_ui`, `tap_ui_ref`, `type_text_ui_ref`, and `swipe_ui_ref`. Keep old hierarchy and raw-coordinate tools unchanged. The smoke test must expect 46 tools.

- [ ] **Step 5: Verify and commit**

```bash
npm --prefix mcp-server test -- ui.test.ts runtimeUi.test.ts smoke.test.ts
npm --prefix mcp-server run build
git add mcp-server/src/android/ui.ts mcp-server/src/android/runtimeUi.ts mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/ui.test.ts mcp-server/test/runtimeUi.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: add fresh ui snapshots and references"
```

Expected: selected tests pass.

### Task 8: Screenshot Normalization And Visual Comparison

**Files:**
- Create: `mcp-server/src/visual/png.ts`
- Create: `mcp-server/src/visual/compare.ts`
- Create: `mcp-server/test/png.test.ts`
- Create: `mcp-server/test/compare.test.ts`
- Modify: `mcp-server/package.json`
- Modify: `mcp-server/package-lock.json`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: exclusive artifact directories and `pngjs`, `pixelmatch`, `ssim.js`.
- Produces: PNG normalization helpers, `compareScreenshots(input)`, and MCP tool `compare_screenshots`.

- [ ] **Step 1: Install locked image dependencies**

Run:

```bash
npm --prefix mcp-server install --save-exact pngjs@7.0.0 pixelmatch@7.2.0 ssim.js@3.5.0
npm --prefix mcp-server install --save-dev --save-exact @types/pngjs@6.0.5
```

Expected: package and lock files record those exact versions.

- [ ] **Step 2: Write PNG primitive tests**

Cover RGBA decode/encode, content-rect bounds validation, bilinear resize to reference dimensions, normalized mask validation in the inclusive 0 through 1 coordinate space, mask application, 50/50 overlay, red heatmap pixels, PNG dimension parsing, and nonblank detection that rejects an all-transparent or single-color frame.

Run: `npm --prefix mcp-server test -- png.test.ts`

Expected: FAIL because `visual/png.ts` is missing.

- [ ] **Step 3: Write comparison contract tests**

Use exact pass/fail semantics:

```typescript
expect(pass).toMatchObject({ ok: true, passed: true, differentPixelRatio: 0, ssim: 1 });
expect(thresholdMiss).toMatchObject({ ok: true, passed: false });
expect(metadataMismatch).toMatchObject({
  ok: false,
  classification: 'SCREENSHOT_METADATA_MISMATCH'
});
```

Assert incompatible orientation/locale/theme/font scale fails before output creation; content rectangles normalize both images; masks ignore approved dynamic regions; output directory must be empty; and valid comparisons always write target, overlay, heatmap, and JSON summary files.

Run: `npm --prefix mcp-server test -- compare.test.ts`

Expected: FAIL because `compareScreenshots` is missing.

- [ ] **Step 4: Implement the comparison contract**

```typescript
export interface CompareScreenshotsInput {
  referencePath: string;
  targetPath: string;
  outputDir: string;
  referenceMetadata: ScreenshotMetadata;
  targetMetadata: ScreenshotMetadata;
  masks?: NormalizedMask[];
  pixelThreshold?: number;
  maxDifferentPixelRatio?: number;
  minSsim?: number;
}

export interface ScreenshotComparisonSummary {
  stateId: string;
  passed: boolean;
  width: number;
  height: number;
  differentPixels: number;
  differentPixelRatio: number;
  ssim: number;
  thresholds: {
    pixelThreshold: number;
    maxDifferentPixelRatio: number;
    minSsim: number;
  };
  masks: NormalizedMask[];
  artifacts: {
    target: string;
    overlay: string;
    heatmap: string;
    summary: string;
  };
}
```

Defaults are pixel threshold `0.1`, maximum different-pixel ratio `0.01`, and minimum SSIM `0.98`. Crop each content rectangle, resize target to reference size with bilinear interpolation, apply masks to both, then compute pixelmatch and SSIM. Use `<stateId>.target.png`, `<stateId>.overlay.png`, `<stateId>.heatmap.png`, and `<stateId>.comparison.json`.

- [ ] **Step 5: Register and verify**

Register `compare_screenshots` with nested Zod schemas matching the interfaces. The smoke test must expect 47 tools.

Run:

```bash
npm --prefix mcp-server test -- png.test.ts compare.test.ts smoke.test.ts
npm --prefix mcp-server run build
```

Expected: selected tests pass and build exits 0.

- [ ] **Step 6: Commit**

```bash
git add mcp-server/package.json mcp-server/package-lock.json mcp-server/src/visual mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/png.test.ts mcp-server/test/compare.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: compare normalized android screenshots"
```

### Task 9: Bounded Screen Recording And Mirror Frame Health

**Files:**
- Create: `mcp-server/src/android/screenrecord.ts`
- Create: `mcp-server/test/screenrecord.test.ts`
- Modify: `mcp-server/src/mirror/browserMirror.ts`
- Modify: `mcp-server/test/browserMirror.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: artifact safety, `adb`, PNG frame health helpers, and browser mirror sessions.
- Produces: `recordScreen(input)`, MCP tool `record_screen`, and expanded `BrowserMirrorSessionInfo.frameHealth`.

- [ ] **Step 1: Write recording lifecycle tests**

Cover duration truncation to 1 through 180 seconds, bitrate truncation to 1,000,000 through 100,000,000, remote path uniqueness, local overwrite refusal, command timeout at duration plus 20 seconds, pull failure, and remote cleanup on every exit path.

Use this command assertion:

```typescript
expect(adbCalls[0]).toEqual([
  '-s', 'emulator-5554', 'shell', 'screenrecord',
  '--time-limit', '3', '--bit-rate', '8000000', remotePath
]);
```

Run: `npm --prefix mcp-server test -- screenrecord.test.ts`

Expected: FAIL because `recordScreen` is missing.

- [ ] **Step 2: Implement bounded recording**

```typescript
export interface RecordScreenInput {
  deviceId: string;
  outputPath: string;
  durationSeconds: number;
  bitRate?: number;
  size?: { width: number; height: number };
}
```

Add `--size <width>x<height>` only when both positive integers are supplied. Pull to a temporary sibling, promote exclusively, and remove the remote MP4 in `finally`.

- [ ] **Step 3: Track browser frame health**

Extend session information with:

```typescript
frameHealth: {
  lastSuccessfulFrameAt: string | null;
  width: number | null;
  height: number | null;
  byteCount: number;
  nonblank: boolean;
  consecutiveFailures: number;
};
```

On every successful `/frame.png`, decode dimensions and update byte count/nonblank status. On capture or decode failure, increment `consecutiveFailures` without erasing the last successful timestamp. Add tests for healthy, blank, and failed frames.

- [ ] **Step 4: Register and verify**

Register `record_screen`; the smoke test must expect 48 tools.

Run:

```bash
npm --prefix mcp-server test -- screenrecord.test.ts browserMirror.test.ts smoke.test.ts
npm --prefix mcp-server run build
```

Expected: selected tests pass.

- [ ] **Step 5: Commit**

```bash
git add mcp-server/src/android/screenrecord.ts mcp-server/src/mirror/browserMirror.ts mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/screenrecord.test.ts mcp-server/test/browserMirror.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: add motion capture and mirror health"
```

### Task 10: Targeted Android Test Runner

**Files:**
- Create: `mcp-server/src/project/androidTests.ts`
- Create: `mcp-server/test/androidTests.test.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: session defaults, project detection, `gradleTaskForModule`, `runCommand`, filesystem JUnit discovery, and `fast-xml-parser`.
- Produces: `buildAndroidTestInvocation`, `parseJUnitReports`, `runAndroidTests`, and MCP tool `run_android_tests`.

- [ ] **Step 1: Write invocation and report tests**

Cover exact Gradle arguments:

```typescript
expect(buildAndroidTestInvocation({
  kind: 'unit', module: 'app', variant: 'debug',
  testClass: 'com.example.PortFixtureUnitTest', testMethod: 'addition'
}).args).toEqual([
  ':app:testDebugUnitTest',
  '--tests', 'com.example.PortFixtureUnitTest.addition'
]);

expect(buildAndroidTestInvocation({
  kind: 'instrumented', module: 'app', variant: 'debug',
  testClass: 'com.example.PortFixtureInstrumentedTest', testMethod: 'advance',
  runnerArguments: { clearPackageData: 'true' }
}).args).toEqual([
  ':app:connectedDebugAndroidTest',
  '-Pandroid.testInstrumentationRunnerArguments.class=com.example.PortFixtureInstrumentedTest#advance',
  '-Pandroid.testInstrumentationRunnerArguments.clearPackageData=true'
]);
```

Parse single and array XML suites, failures, errors, skipped tests, durations, and failure messages. Verify `ANDROID_SERIAL` is set only for instrumented runs. A Gradle nonzero exit with JUnit XML returns `ok: true, passed: false`; no XML returns `ANDROID_TEST_RESULT_UNAVAILABLE`.

Run: `npm --prefix mcp-server test -- androidTests.test.ts`

Expected: FAIL because the test runner module is missing.

- [ ] **Step 2: Implement structured summaries**

```typescript
export interface RunAndroidTestsInput {
  cwd?: string;
  module?: string;
  variant?: string;
  deviceId?: string;
  kind: 'unit' | 'instrumented';
  testClass?: string;
  testMethod?: string;
  runnerArguments?: Record<string, string>;
}

export interface AndroidTestSummary {
  passed: boolean;
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
  durationSeconds: number;
  junitPaths: string[];
  failedTests: Array<{ className: string; name: string; message: string }>;
}
```

Sort runner argument keys and report paths for deterministic output. Search unit XML under `app/build/test-results/test<Variant>UnitTest` and device XML under `app/build/outputs/androidTest-results/connected/<variant>`.

- [ ] **Step 3: Register the final tool**

Register `run_android_tests`. Keep the old broad `run_unit_tests` and `run_instrumented_tests` tools. Update smoke coverage to assert the complete 49-name list, not only a count.

- [ ] **Step 4: Verify and commit**

```bash
npm --prefix mcp-server test -- androidTests.test.ts smoke.test.ts
npm --prefix mcp-server run build
git add mcp-server/src/project/androidTests.ts mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/androidTests.test.ts mcp-server/test/smoke.test.ts
git commit -m "feat: add targeted android test reporting"
```

Expected: selected tests pass and all 49 tools are registered.

### Task 11: Core Porting, Scaffolding, Compose, And Refactor Skills

**Files:**
- Create: `skills/ios-to-android-port/SKILL.md`
- Create: `skills/ios-to-android-port/references/workflow.md`
- Create: `skills/ios-to-android-port/references/port-manifest.md`
- Create: `skills/android-project-scaffolding/SKILL.md`
- Create: `skills/android-project-scaffolding/references/template-contract.md`
- Modify: `skills/android-compose-ui-patterns/SKILL.md`
- Create: `skills/android-compose-ui-patterns/references/component-index.md`
- Create: `skills/android-compose-ui-patterns/references/state-navigation.md`
- Create: `skills/android-compose-ui-patterns/references/layout-motion-accessibility.md`
- Create: `skills/android-compose-ui-patterns/references/testing.md`
- Create: `skills/android-compose-view-refactor/SKILL.md`
- Create: `skills/android-compose-view-refactor/references/refactor-checklist.md`

**Interfaces:**
- Consumes: Build iOS Apps source evidence when available and the MCP tool names implemented in Tasks 2 through 10.
- Produces: four validated skills with concise routing files and concrete reference contracts.

- [ ] **Step 1: Invoke the skill-authoring workflow**

Read and follow:

```bash
sed -n '1,320p' ~/.codex/plugins/cache/openai-curated-remote/superpowers/6.1.1/skills/writing-skills/SKILL.md
sed -n '1,320p' ~/.codex/skills/.system/skill-creator/SKILL.md
```

Expected: authoring and validation rules are available before editing any skill.

- [ ] **Step 2: Write `ios-to-android-port` as the sole entry router**

Its `SKILL.md` must direct the agent through this exact order: source inventory, source-reference capture or screenshot fallback, app-owned/platform-owned split, manifest creation, one vertical slice, Android doctor/session/scaffold/emulator, implementation routing, runtime UI proof, visual comparison, focused tests, and intentional-difference recording. `references/port-manifest.md` defines these required fields:

```yaml
portId: string
sourceRoot: absolute path
targetRoot: absolute path
sourceEvidenceMode: build-ios-apps | supplied-screenshots
environment:
  sourceDevice: string
  targetAvd: string
  orientation: portrait | landscape
  locale: string
  theme: light | dark
  fontScale: number
states:
  - id: string
    route: string
    fixture: string
    sourceArtifact: absolute path
    targetArtifact: absolute path | null
    masks: normalized rectangles
    interactions: ordered actions
    platformDifferences: reason and owner
```

The workflow must stop a slice when build, fresh UI, comparison, or focused tests lack evidence.

- [ ] **Step 3: Write project scaffolding guidance**

Route empty targets to `android_doctor`, `scaffold_compose_app`, and `set_session_defaults`. Document the locked versions from Task 4, secret boundaries (`local.properties`, environment variables, untracked local config), package/resource layout, fixture build behavior, and the non-empty destination refusal. State explicitly that credentials and machine SDK paths never enter generated files.

- [ ] **Step 4: Expand Compose into a reference-backed index**

Keep `SKILL.md` under 180 lines. Its component index must route these topics:

| Topic | Required Android APIs and decisions |
| --- | --- |
| App shell | root dependency wiring, `Scaffold`, system bars, insets |
| Navigation | Navigation Compose, typed routes, per-tab history, deep links, predictive/back behavior |
| State | immutable screen state, `StateFlow`, lifecycle-aware collection, event channels |
| Effects | keyed `LaunchedEffect`, `DisposableEffect`, cancellation, latest callbacks |
| Content states | loading, empty, content, recoverable error, terminal error |
| Collections | lazy lists, stable keys, pagers, scroll preservation |
| Input | forms, focus, IME, sheets, touch targets |
| Motion | transitions, shared elements, stable animation state, reduced motion |
| Adaptation | window size/insets without changing product identity |
| Accessibility | semantics, descriptions, contrast, font scale, `testTagsAsResourceId` |
| Fixtures | deterministic previews and state-specific fixtures |
| Media | composable/controller lifecycle boundary and player reuse |

Each reference includes one compile-oriented Compose snippet and a runtime verification route using the new MCP tools.

- [ ] **Step 5: Write view-refactor guidance**

Require a `ScreenState` data class, sealed `ScreenEvent`, explicit state holder owner, `SavedStateHandle` decision, platform adapter boundary, repository/media controller isolation, stable lazy identity, recomposition boundary review, deterministic preview, and unit/UI test seam. Include a before/after checklist that forbids behavioral or visual changes during extraction.

- [ ] **Step 6: Validate all four skills**

```bash
for skill in ios-to-android-port android-project-scaffolding android-compose-ui-patterns android-compose-view-refactor; do
  python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py "skills/$skill"
done
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Expected: every skill and the plugin validate successfully.

- [ ] **Step 7: Commit**

```bash
git add skills/ios-to-android-port skills/android-project-scaffolding skills/android-compose-ui-patterns skills/android-compose-view-refactor
git commit -m "docs: add native ios to compose porting skills"
```

### Task 12: Conditional Liquid Glass, Media3, And Visual-Parity Skills

**Files:**
- Create: `skills/android-liquid-glass-porting/SKILL.md`
- Create: `skills/android-liquid-glass-porting/references/source-mapping.md`
- Create: `skills/android-liquid-glass-porting/references/rendering-tiers.md`
- Create: `skills/android-liquid-glass-porting/references/verification.md`
- Create: `skills/android-media3-compose/SKILL.md`
- Create: `skills/android-media3-compose/references/playback-patterns.md`
- Create: `skills/android-media3-compose/references/fixtures.md`
- Create: `skills/android-visual-parity/SKILL.md`
- Create: `skills/android-visual-parity/references/capture-manifest.md`
- Create: `skills/android-visual-parity/references/comparison.md`

**Interfaces:**
- Consumes: the port manifest, `compare_screenshots`, `record_screen`, browser frame health, Compose runtime APIs, Android graphics APIs, and Media3 1.10.1.
- Produces: three validated specialist skills with source-conditional routing and measurable acceptance rules.

- [ ] **Step 1: Write the Liquid Glass activation and source map**

The skill must begin with this gate: activate only when source code/evidence contains `glassEffect`, `GlassEffectContainer`, interactive/prominent glass, `glassEffectID`, glass unions/morphing, or an explicit user request. Otherwise return to ordinary Compose patterns.

Map source constructs to app-level Android APIs:

```kotlin
enum class GlassRenderingTier { Agsl, RenderEffect, TonalFallback }

@Composable
fun GlassSurface(
    modifier: Modifier = Modifier,
    interactive: Boolean = false,
    content: @Composable BoxScope.() -> Unit
)

@Composable
fun GlassGroup(
    mergeDistance: Dp,
    content: @Composable () -> Unit
)

@Composable
fun GlassButton(
    onClick: () -> Unit,
    prominent: Boolean = false,
    content: @Composable RowScope.() -> Unit
)
```

Document grouping/morph identity separately from rendering so the public app API stays stable across tiers.

- [ ] **Step 2: Define all rendering tiers and guardrails**

The references must prescribe:

1. Android 13+: AGSL `RuntimeShader` for refraction/highlight/tint when shader compilation and device capability checks pass.
2. Android 12+: `RenderEffect` blur plus tint, border, highlight, and pressed treatment.
3. Older, disabled, power-constrained, reduced-transparency, or failed-effect environments: opaque-enough tonal material preserving shape, hierarchy, spacing, and semantics.

Require grouped offscreen work, no independent blur per scrolling row, reduced-motion behavior, touch semantics, legible contrast, tier logging in verification output, and no Apple-owned visual resources.

- [ ] **Step 3: Define focused glass verification**

Require bright, dark, image, and video backgrounds; static screenshot comparison at representative states; bounded recording for morph/pressed/scroll states; active tier capture; and a focused frame-time sample whose p95 must remain within the project budget or 16.7 ms at 60 Hz when no project budget exists. Capture that sample with `adb -s <deviceId> shell dumpsys gfxinfo <packageName> reset`, run the bounded interaction, then save `adb -s <deviceId> shell dumpsys gfxinfo <packageName> framestats`; make clear that this guardrail is not full performance profiling.

- [ ] **Step 4: Write Media3 Compose patterns**

Cover local and remote sources, one active vertical-pager item, player reuse, repeat mode, pause/mute/buffering/error, lifecycle pause/release, audio focus, deterministic queued replacement at media boundaries, dual-player crossfade with cleanup, and synchronized audio/video response playback. Explicitly state that pseudo-call media queues are not WebRTC and do not justify camera or microphone code.

Fixture states are exactly: static thumbnail, preparing, playing-muted, playing-audible, buffering, playback-failed, queued-replacement, crossfade, and lifecycle-paused.

- [ ] **Step 5: Write visual parity workflow**

Require state IDs, fixture IDs, viewport/orientation/locale/theme/font scale, app-owned content rectangles, normalized masks with reasons, thresholds, target/overlay/heatmap/JSON artifacts, and intentional differences with owner. Explain that system-owned Android surfaces are accepted only through an explicit mask or documented substitution, never by raising a global threshold.

For motion, require deterministic actions, bounded recordings, named keyframe times, and comparison of matching keyframes rather than frame-rate identity.

- [ ] **Step 6: Validate all three skills**

```bash
for skill in android-liquid-glass-porting android-media3-compose android-visual-parity; do
  python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py "skills/$skill"
done
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Expected: every skill and the plugin validate successfully.

- [ ] **Step 7: Commit**

```bash
git add skills/android-liquid-glass-porting skills/android-media3-compose skills/android-visual-parity
git commit -m "docs: add glass media and parity porting skills"
```

### Task 13: Cooperative Workflow Documentation And Live Acceptance

**Files:**
- Create: `docs/porting/build-ios-apps-cooperation.md`
- Create: `mcp-server/scripts/live-porting-acceptance.mjs`
- Modify: `mcp-server/package.json`
- Modify: `.codex-plugin/plugin.json`
- Modify: `README.md`

**Interfaces:**
- Consumes: all 49 registered tools, an explicitly named stopped AVD, and the generated scaffold fixture.
- Produces: reproducible static/live commands, durable acceptance artifacts, and accurate plugin discovery text.

- [ ] **Step 1: Update plugin-facing descriptions**

Keep manifest name `build-android-apps`. Expand description, long description, keywords, and default prompt to name native Compose scaffolding, emulator automation, iOS-to-Android porting, visual parity, Liquid Glass translation, and Media3. Do not claim Play publishing, WebRTC, full profiling, or completed `frontend2` porting.

- [ ] **Step 2: Document the cooperative source/target workflow**

`build-ios-apps-cooperation.md` must show two exact routes:

```text
Build iOS Apps installed:
SwiftUI source -> iOS simulator state capture -> port manifest -> Compose target -> Android evidence

Build iOS Apps unavailable:
SwiftUI source + supplied screenshots/state notes -> port manifest -> Compose target -> Android evidence
```

List ownership boundaries, manifest handoff fields, one-slice gate, Android-native substitutions, conditional glass activation, and the fact that backend integration is a separate scope.

- [ ] **Step 3: Add the live acceptance script**

Add package script:

```json
"acceptance:porting": "npm run build && node scripts/live-porting-acceptance.mjs"
```

The script must require `ANDROIDBUILD_ACCEPTANCE_AVD`, create all work under `mkdtemp`, refuse to start if that AVD is already running, and execute this ordered state machine through exported handlers:

```text
doctor -> scaffold -> set defaults -> ensure emulator -> build/install/launch
-> fresh snapshot -> ref type/tap -> wait for Advanced
-> screenshot -> identical-reference passing comparison
-> intentionally changed-reference failing comparison
-> three-second recording -> browser mirror frame health
-> one unit test -> one instrumented test
-> stop mirror -> stop app -> stop owned emulator -> remove temporary project
```

Wrap cleanup in `finally`. Preserve the visual summaries and screen recording by copying them to `ANDROIDBUILD_ACCEPTANCE_OUTPUT` when supplied; otherwise print their temporary paths before cleanup and retain that output directory. Assert the pass comparison has `passed: true`, the changed reference has `passed: false`, both test summaries pass, mirror health is nonblank with positive dimensions/bytes, and final emulator status is `stopped`.

- [ ] **Step 4: Update README verification**

Document Node static verification, the `ANDROIDBUILD_ACCEPTANCE_AVD=<exact-name> npm --prefix mcp-server run acceptance:porting` command, expected artifacts, cleanup guarantees, the 49-tool total, the seven porting skills, and the cooperative Build iOS Apps route. Keep older Phase 1/2 sections as compatibility history.

- [ ] **Step 5: Run static documentation checks**

```bash
npm --prefix mcp-server run build
node --check mcp-server/scripts/live-porting-acceptance.mjs
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Expected: build, syntax check, and plugin validation all exit 0.

- [ ] **Step 6: Run live acceptance from a stopped AVD**

```bash
ANDROIDBUILD_ACCEPTANCE_AVD=Pixel_8_API_36 \
ANDROIDBUILD_ACCEPTANCE_OUTPUT="$PWD/.artifacts/porting-acceptance-$(date +%Y%m%d-%H%M%S)" \
npm --prefix mcp-server run acceptance:porting
```

Expected terminal summary:

```text
doctor: PASS
scaffold: PASS
emulator: PASS
runtime-ui: PASS
visual-pass-case: PASS
visual-fail-case: PASS
screen-recording: PASS
mirror-frame-health: PASS
unit-tests: PASS
instrumented-tests: PASS
cleanup: PASS
```

If the exact AVD does not exist or the required API 36.1/build-tools packages are missing, stop here with the doctor output; do not substitute another AVD silently.

- [ ] **Step 7: Commit**

```bash
git add .codex-plugin/plugin.json README.md docs/porting/build-ios-apps-cooperation.md mcp-server/package.json mcp-server/scripts/live-porting-acceptance.mjs
git commit -m "docs: add porting ready acceptance workflow"
```

### Task 14: Full Verification, Cachebuster, And Reinstall Gate

**Files:**
- Modify only through the official helper: `.codex-plugin/plugin.json`
- No marketplace file is edited by hand.

**Interfaces:**
- Consumes: complete source tree, a successful Task 13 live run, plugin-creator cachebuster scripts, and an existing local marketplace entry pointing to this source.
- Produces: final verification evidence and an installed cache-busted plugin ready for a new Codex task.

- [ ] **Step 1: Run the complete static suite from fresh dependencies**

```bash
rm -rf mcp-server/node_modules mcp-server/dist
npm --prefix mcp-server ci
npm --prefix mcp-server test
npm --prefix mcp-server run build
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git diff --check
```

Expected: every test passes, TypeScript and validation exit 0, and `git diff --check` prints nothing.

- [ ] **Step 2: Verify acceptance evidence and process cleanup**

Inspect the latest Task 13 summary and run:

```bash
adb devices -l
pgrep -af 'emulator.*Pixel_8_API_36' || true
pgrep -af 'adb.*screenrecord|adb.*logcat|androidbuildmcp' || true
```

Expected: the acceptance AVD is absent, and no plugin-owned emulator, recording, logcat, mirror, or acceptance process remains. Unrelated user processes must not be terminated.

- [ ] **Step 3: Confirm the installation source before mutation**

```bash
codex plugin list
test -f ~/.agents/plugins/marketplace.json && \
  python3 ~/.codex/skills/.system/plugin-creator/scripts/read_marketplace_name.py
```

Proceed only when a listed local marketplace entry for `build-android-apps` resolves to `/Users/johnhuh619/plugins/android-builder-plugin`. If no entry exists, the source differs, or the marketplace is remote, stop with `LOCAL_MARKETPLACE_SOURCE_MISMATCH`; do not create or rewrite marketplace state as part of this implementation.

- [ ] **Step 4: Apply the official cachebuster and reinstall**

After the source match is proven:

```bash
python3 ~/.codex/skills/.system/plugin-creator/scripts/update_plugin_cachebuster.py "$PWD"
MARKETPLACE_NAME="$(python3 ~/.codex/skills/.system/plugin-creator/scripts/read_marketplace_name.py)"
codex plugin add "build-android-apps@${MARKETPLACE_NAME}"
```

For a confirmed non-default local marketplace, pass its `marketplace.json` path to `read_marketplace_name.py` and install from the returned name. Expected: cachebuster changes only the manifest version suffix and `codex plugin add` reports a successful install.

- [ ] **Step 5: Revalidate the cache-busted source**

```bash
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
npm --prefix mcp-server test
npm --prefix mcp-server run build
git diff --check
```

Expected: all checks pass again.

- [ ] **Step 6: Commit the cachebuster**

```bash
git add .codex-plugin/plugin.json
git commit -m "chore: refresh build android apps plugin"
```

- [ ] **Step 7: Final evidence checklist**

Before declaring Phase 2.5 complete, confirm all of the following are true:

```text
[x] 49 MCP tools registered and old 28 contracts retained
[x] seven porting skills validate
[x] doctor reports actionable Java/Gradle/SDK/IDE state
[x] scaffold refuses content and creates a runnable wrapper project
[x] AVD lifecycle proves readiness and ownership cleanup
[x] build/install/launch proves foreground package
[x] fresh refs reject changed hierarchy
[x] visual comparison emits target/overlay/heatmap/JSON for pass and fail cases
[x] bounded recording and nonblank mirror health pass
[x] targeted unit and instrumented results are structured
[x] frontend2/AND remains untouched
[x] live fixture started from a stopped AVD and left no owned process
[x] local marketplace source matched, cachebuster ran, and reinstall succeeded
```

Start a new Codex task before testing the installed skill/tool inventory so the app loads the refreshed plugin process.

## Execution Order

Execute Tasks 1 through 10 sequentially because their public types and registrations build on one another. Tasks 11 and 12 may run in parallel after Task 10 because they edit independent skill directories. Task 13 consumes both skill groups and the full tool surface. Task 14 is the only completion gate.

## Expected Commit Series

```text
refactor: centralize artifact safety contracts
feat: add android environment doctor
feat: add validated android session defaults
feat: scaffold native compose applications
feat: manage owned android emulators
feat: add atomic android app lifecycle
feat: add fresh ui snapshots and references
feat: compare normalized android screenshots
feat: add motion capture and mirror health
feat: add targeted android test reporting
docs: add native ios to compose porting skills
docs: add glass media and parity porting skills
docs: add porting ready acceptance workflow
chore: refresh build android apps plugin
```
