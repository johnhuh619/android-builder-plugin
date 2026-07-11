# Build Android Apps Lean Porting Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the plugin convenient for native iOS-to-Android porting and new
native Android app creation without building the deferred advanced MCP tool
surface.

**Architecture:** Keep the existing 38-tool Android MCP server as the execution
layer and finish only its retained owned-emulator lifecycle. Add five focused
skills as the reasoning layer: project scaffolding, Compose UI patterns, Compose
view refactoring, conditional Liquid Glass translation, and a top-level
iOS-to-Android port router. Prove the workflow with one real read-only SwiftUI
screen ported into an isolated temporary Compose project.

**Tech Stack:** TypeScript 5.5, Node.js 20+, Vitest 2, MCP SDK, Zod, Gradle 9.1,
Android Gradle Plugin 9.0.1, Kotlin 2.2.10, Compose BOM 2026.04.01, Android SDK
36.1, JDK 17, ADB, Android Emulator, Markdown Codex skills, XcodeBuildMCP, and
SwiftUI source evidence.

## Global Constraints

- Execute in the existing isolated worktree
  `/Users/johnhuh619/plugins/android-builder-plugin/.worktrees/porting-ready-implementation`.
- Preserve unrelated user changes and never touch
  `/Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/AND`.
- Treat `/Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/IOS` as read-only.
- Freeze the MCP registry at exactly 38 tools. Do not implement former Tasks 6
  through 10 or register compound lifecycle, fresh-reference, visual-diff,
  recording, or structured test-result tools.
- Keep output native: Jetpack Compose and Android lifecycle, back, inset,
  permission, accessibility, keyboard, and system behavior.
- Do not add a cross-platform runtime, WebView shell, Flutter, React Native, or
  Kotlin Multiplatform layer.
- Do not copy Apple frameworks, SF Symbols, Apple fonts, or protected Apple
  design assets.
- Activate Liquid Glass guidance only when source evidence uses it or the user
  explicitly requests it. A legible tonal fallback is a valid result.
- Keep backend/API integration, signed release, store publishing, billing,
  high-end profiling, and full-product porting out of this milestone.
- Use deterministic fixture data for the live port. Never place secrets,
  machine SDK paths, or credentials in generated source.
- Never run a real AVD wipe during verification. Destructive operations require
  exact explicit intent.
- Keep acceptance projects and evidence below ignored `.superpowers/acceptance`
  or a temporary directory. Commit only source, tests, skills, and concise docs.
- Use TDD for TypeScript and contract tests. Use the writing-skills pressure-test
  and validator workflow for skills.
- End every task with an independent review. Resolve every Critical and
  Important finding before committing that task.
- Stage only files listed by the current task and commit frequently.

---

## File Structure

| Path | Responsibility |
| --- | --- |
| `mcp-server/src/android/avd.ts` | Strict AVD discovery within caller deadlines |
| `mcp-server/src/android/emulator.ts` | Per-AVD lifecycle serialization and process ownership |
| `mcp-server/src/android/emulatorRuntime.ts` | Report-console binding, exclusive reset lease, quarantine reset primitive |
| `mcp-server/test/emulator.test.ts` | Lifecycle ownership, deadline, readiness, and stop contracts |
| `mcp-server/test/emulatorRuntime.test.ts` | Reporter, lease, AVD identity, and reset contracts |
| `mcp-server/test/portingSkills.test.ts` | Skill frontmatter, reference, routing, and frozen-tool contracts |
| `skills/android-project-scaffolding/` | New and existing Android project entry workflow |
| `skills/android-compose-ui-patterns/` | Indexed SwiftUI-to-Compose implementation patterns |
| `skills/android-compose-view-refactor/` | Behavior-preserving screen decomposition guidance |
| `skills/android-liquid-glass-porting/` | Source-conditional glass mapping and fallbacks |
| `skills/ios-to-android-port/` | Vertical-slice orchestration and port manifest |
| `docs/porting/build-ios-apps-cooperation.md` | Source/target plugin ownership and fallback routes |
| `docs/porting/lean-porting-acceptance.md` | Reproducible representative-screen acceptance record |
| `.codex-plugin/plugin.json` | Accurate discovery metadata and cache-busted version |
| `README.md` | User workflow, lean scope, verification, and deferred work |

### Task 1: Finish The Retained Owned-Emulator Lifecycle

**Files:**
- Modify: `mcp-server/src/android/avd.ts`
- Modify: `mcp-server/src/android/emulator.ts`
- Create: `mcp-server/src/android/emulatorRuntime.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/test/emulator.test.ts`
- Create: `mcp-server/test/emulatorRuntime.test.ts`
- Modify: `mcp-server/test/smoke.test.ts`

**Interfaces:**
- Consumes: existing `runCommand`, ADB parsing, session defaults, artifact
  failures, and the Task 5 implementation already present in the dirty tree.
- Produces: `list_avds`, `ensure_emulator`, `get_emulator_status`,
  `stop_emulator`, and confirmed `wipe_emulator`, with the registry fixed at 38.

- [ ] **Step 1: Reconfirm the retained scope and dirty-tree ownership**

Run:

```bash
git status --short
sed -n '1,280p' .superpowers/sdd/task-5-report.md
rg -n -- '-wipe-data|adb emu kill|emu kill' mcp-server/src mcp-server/test
```

Expected: only the eight Task 1 source/test paths are dirty or untracked; no
production code delegates reset to `-wipe-data` or stop to `adb emu kill`.

- [ ] **Step 2: Complete the two typed lease fixtures**

In `mcp-server/test/emulatorRuntime.test.ts`, make both ad-hoc leases satisfy
`AvdExclusiveLease` without changing their behavior:

```typescript
const lease = {
  avdPath,
  isHeld: async () => true,
  release: async () => undefined
};
```

and:

```typescript
const lease = {
  avdPath,
  isHeld: async () => {
    checks += 1;
    return checks < 3;
  },
  release: async () => undefined
};
```

- [ ] **Step 3: Run the focused lifecycle suite**

Run:

```bash
npm --prefix mcp-server test -- emulator.test.ts emulatorRuntime.test.ts smoke.test.ts
npm --prefix mcp-server run build
```

Expected: 52 emulator tests, 11 runtime tests, 23 smoke tests, and TypeScript
build pass. If counts grow from review fixes, all tests still pass.

- [ ] **Step 4: Obtain the final independent review**

Invoke `superpowers:requesting-code-review` and dispatch a fresh read-only
reviewer over the complete diff from `e5f5a8e` through the dirty tree. Require
the reviewer to inspect exact report-console ownership, pending no-serial
children, direct-child stop, per-AVD serialization, caller deadlines, POSIX and
Windows lease semantics, `AvdId` binding, quarantine moves, and registry count.

Expected: no Critical or Important finding. Reproduce any accepted finding with
a failing test before changing implementation, then rerun Step 3.

- [ ] **Step 5: Run full static verification**

Run:

```bash
npm --prefix mcp-server test
npm --prefix mcp-server run build
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git diff --check
```

Expected: at least 249 tests pass, TypeScript and plugin validation exit 0, and
`git diff --check` prints nothing.

- [ ] **Step 6: Run one ownership-safe live boot and stop**

First prove the exact AVD exists and is stopped:

```bash
$ANDROID_HOME/emulator/emulator -list-avds
adb devices -l
pgrep -af 'emulator.*phase2_api36' || true
```

Then keep ownership in one Node process:

```bash
ANDROIDBUILD_ACCEPTANCE_AVD=phase2_api36 node --input-type=module <<'NODE'
import {
  ensureEmulator,
  getEmulatorStatus,
  stopEmulator
} from './mcp-server/dist/android/emulator.js';

const avdName = process.env.ANDROIDBUILD_ACCEPTANCE_AVD;
if (!avdName) throw new Error('ANDROIDBUILD_ACCEPTANCE_AVD is required');

const before = await getEmulatorStatus({ avdName });
if (!before.ok || before.state !== 'stopped') {
  throw new Error(`AVD precondition failed: ${JSON.stringify(before)}`);
}

let started;
try {
  started = await ensureEmulator({
    avdName,
    headless: true,
    timeoutMs: 240_000
  });
  if (!started.ok || !started.owned || started.state !== 'ready' || !started.deviceId) {
    throw new Error(`ensure failed: ${JSON.stringify(started)}`);
  }

  const ready = await getEmulatorStatus({ avdName });
  if (!ready.ok || !ready.owned || ready.deviceId !== started.deviceId || ready.state !== 'ready') {
    throw new Error(`status mismatch: ${JSON.stringify(ready)}`);
  }
  console.log(JSON.stringify({ ensure: started, status: ready }, null, 2));
} finally {
  if (started?.ok && started.owned) {
    const stopped = await stopEmulator({ avdName });
    if (!stopped.ok || stopped.state !== 'stopped') {
      throw new Error(`stop failed: ${JSON.stringify(stopped)}`);
    }
    console.log(JSON.stringify({ stop: stopped }, null, 2));
  }
}
NODE
```

Expected: the same exact reported serial reaches `ready`, `owned` remains true,
stop returns `stopped`, `adb devices -l` no longer lists it, and no emulator
process remains. Do not call `wipeEmulator`.

- [ ] **Step 7: Commit the reviewed lifecycle**

```bash
git add mcp-server/src/android/avd.ts \
  mcp-server/src/android/emulator.ts \
  mcp-server/src/android/emulatorRuntime.ts \
  mcp-server/src/index.ts \
  mcp-server/src/tools/handlers.ts \
  mcp-server/test/emulator.test.ts \
  mcp-server/test/emulatorRuntime.test.ts \
  mcp-server/test/smoke.test.ts
git commit -m "fix: bind android emulator ownership and reset safety"
```

### Task 2: Add The Safe Android Project Entry Skill

**Files:**
- Create: `skills/android-project-scaffolding/SKILL.md`
- Create: `skills/android-project-scaffolding/references/template-contract.md`
- Create: `mcp-server/test/portingSkills.test.ts`

**Interfaces:**
- Consumes: `android_doctor`, `detect_project`, `scaffold_compose_app`,
  `set_session_defaults`, and `SCAFFOLD_VERSIONS`.
- Produces: a validated project-entry skill for both new Android apps and empty
  Android targets created during a port.

- [ ] **Step 1: Invoke the skill-authoring workflow**

Invoke `superpowers:writing-skills` and `skill-creator`, then read the current
project patterns:

```bash
sed -n '1,220p' skills/android-debugger-agent/SKILL.md
sed -n '1,180p' mcp-server/src/project/scaffold.ts
```

- [ ] **Step 2: Write the failing skill contract test**

Create `mcp-server/test/portingSkills.test.ts` with:

```typescript
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function skillPath(name: string, relativePath = 'SKILL.md'): string {
  return resolve(repositoryRoot, 'skills', name, relativePath);
}

function readSkill(name: string, relativePath = 'SKILL.md'): string {
  return readFileSync(skillPath(name, relativePath), 'utf8');
}

function expectReferenceLinksToExist(name: string): void {
  const skill = readSkill(name);
  const links = [...skill.matchAll(/\]\((references\/[^)#]+)(?:#[^)]+)?\)/g)].map(
    (match) => match[1]!
  );
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    expect(existsSync(skillPath(name, link))).toBe(true);
  }
}

describe('lean porting skills', () => {
  it('routes new and existing Android projects without unsafe overwrite', () => {
    const skill = readSkill('android-project-scaffolding');
    expect(skill).toContain('name: android-project-scaffolding');
    expect(skill).toContain('android_doctor');
    expect(skill).toContain('detect_project');
    expect(skill).toContain('scaffold_compose_app');
    expect(skill).toContain('set_session_defaults');
    expect(skill).toContain('non-empty');
    expect(skill).toContain('local.properties');
    expectReferenceLinksToExist('android-project-scaffolding');
  });
});
```

- [ ] **Step 3: Run the test to verify RED**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts
```

Expected: FAIL because `skills/android-project-scaffolding/SKILL.md` does not
exist.

- [ ] **Step 4: Write the project-entry skill and template contract**

The root skill must contain this routing contract:

```markdown
## Route

1. Run `android_doctor` before changing project files.
2. If Gradle files exist, run `detect_project`; preserve the existing wrapper,
   module layout, dependency catalog, theme, and SDK policy.
3. If the requested destination is missing or empty, call
   `scaffold_compose_app` with explicit `destination`, `projectName`,
   `applicationId`, and optional `packageName`.
4. Refuse a non-empty destination. Never move, delete, or merge its contents to
   force scaffolding.
5. Call `set_session_defaults` only after project, module, application ID, AVD,
   and output directory are known.
6. Build the untouched scaffold before feature work.
```

Link `[Template contract](references/template-contract.md)` from `SKILL.md`.
The reference must record these exact generated defaults:

```text
Gradle 9.1.0
Android Gradle Plugin 9.0.1
Kotlin 2.2.10
Compose BOM 2026.04.01
Media3 1.10.1
compileSdk 36.1
targetSdk 36
minSdk 23
JDK 17
```

It must also state that `local.properties`, environment variables, and untracked
local configuration own machine paths and secrets; generated Gradle and Kotlin
files never do. Repeat this boundary in the root `SKILL.md`, not only in the
reference.

- [ ] **Step 5: Run GREEN validation**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts
python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py skills/android-project-scaffolding
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Expected: the contract test, skill validator, and plugin validator pass.

- [ ] **Step 6: Review and commit**

Run a fresh skill review. Resolve Critical and Important findings, then:

```bash
git add skills/android-project-scaffolding mcp-server/test/portingSkills.test.ts
git commit -m "docs: add safe android project scaffolding skill"
```

### Task 3: Expand Compose Translation And View Refactoring

**Files:**
- Modify: `skills/android-compose-ui-patterns/SKILL.md`
- Create: `skills/android-compose-ui-patterns/references/component-index.md`
- Create: `skills/android-compose-ui-patterns/references/state-navigation.md`
- Create: `skills/android-compose-ui-patterns/references/layout-input-motion.md`
- Create: `skills/android-compose-ui-patterns/references/media3.md`
- Create: `skills/android-compose-ui-patterns/references/verification.md`
- Create: `skills/android-compose-view-refactor/SKILL.md`
- Create: `skills/android-compose-view-refactor/references/refactor-checklist.md`
- Modify: `mcp-server/test/portingSkills.test.ts`

**Interfaces:**
- Consumes: native SwiftUI source observations, existing project conventions,
  `android-debugger-agent`, and `android-emulator-browser`.
- Produces: indexed implementation guidance and a behavior-preserving refactor
  contract used by the top-level port router.

- [ ] **Step 1: Add failing Compose and refactor contracts**

Append inside the existing `describe` block:

```typescript
it('routes Compose translation through focused references', () => {
  const skill = readSkill('android-compose-ui-patterns');
  for (const topic of [
    'App shell', 'Navigation', 'State and effects', 'Lists and pagers',
    'Forms and focus', 'Motion', 'Accessibility', 'Media3', 'Verification'
  ]) {
    expect(skill).toContain(topic);
  }
  expect(skill.split('\n').length).toBeLessThanOrEqual(180);
  expectReferenceLinksToExist('android-compose-ui-patterns');
});

it('requires behavior-preserving Compose view refactoring', () => {
  const skill = readSkill('android-compose-view-refactor');
  for (const term of [
    'ScreenState', 'ScreenEvent', 'SavedStateHandle', 'stable keys',
    'recomposition', 'preview', 'behavior', 'visual'
  ]) {
    expect(skill).toContain(term);
  }
  expectReferenceLinksToExist('android-compose-view-refactor');
});
```

- [ ] **Step 2: Run RED**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts
```

Expected: FAIL for missing references and missing
`android-compose-view-refactor`.

- [ ] **Step 3: Replace the Compose root with an index**

Keep `SKILL.md` at or below 180 lines. Its routing table must map:

| Source concern | Android decision | Reference |
| --- | --- | --- |
| App shell and insets | `Scaffold`, edge-to-edge, system bars | `component-index.md` |
| Navigation and back | Navigation Compose, typed routes, Android back | `state-navigation.md` |
| State and effects | immutable state, `StateFlow`, lifecycle collection | `state-navigation.md` |
| Lists, pagers, forms, focus | stable keys, IME, sheets, touch targets | `layout-input-motion.md` |
| Motion and adaptation | stable transitions, reduced motion, window size | `layout-input-motion.md` |
| Media | player/controller ownership and active-page playback | `media3.md` |
| Runtime proof | build, launch, screenshot, hierarchy, interaction | `verification.md` |

Each link must be a Markdown link of the form
`[State and navigation](references/state-navigation.md)` so the contract test
can verify it.

- [ ] **Step 4: Write compile-oriented state and navigation patterns**

`state-navigation.md` must include this ownership shape:

```kotlin
data class ScreenState(
    val loading: Boolean = false,
    val items: List<ItemUi> = emptyList(),
    val errorMessage: String? = null,
)

sealed interface ScreenEvent {
    data object Retry : ScreenEvent
    data class ItemSelected(val id: String) : ScreenEvent
}

@Composable
fun ExampleRoute(viewModel: ExampleViewModel) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    ExampleScreen(state = state, onEvent = viewModel::onEvent)
}
```

Explain keyed `LaunchedEffect`, `DisposableEffect` cleanup,
`rememberUpdatedState`, cancellation, route argument ownership, per-tab history,
deep links, and predictive/system back without passing `NavController` to leaf
composables.

- [ ] **Step 5: Write layout, input, motion, accessibility, and Media3 patterns**

The references must make these decisions explicit:

```text
Lazy collections use stable domain keys.
Text input owns focus and IME actions at the screen boundary.
System insets are applied once at the app shell, not copied from iOS values.
Motion preserves meaning and ordering, not iOS frame timing.
Reduced motion removes nonessential movement without hiding state changes.
Interactive semantics expose a label, role, state, and at least a 48 dp target.
External UI automation uses visible text/content descriptions or exposed test tags.
Media3 players belong to a controller/state holder and only the active pager item plays.
```

`media3.md` must cover local/remote media, buffering, mute, error, lifecycle
pause/release, player reuse, deterministic fixture states, and queued replacement.
It must not claim WebRTC, camera, or microphone support.

- [ ] **Step 6: Write behavior-preserving view-refactor guidance**

The root skill routes to `refactor-checklist.md`. Require an explicit
`ScreenState`, sealed `ScreenEvent`, state-holder owner, `SavedStateHandle`
decision, platform adapter boundary, stable lazy identity, recomposition review,
deterministic preview, and unit/UI test seam.

The checklist must begin and end with these invariants:

```text
Before extraction: capture current screenshots, interactions, and state ownership.
During extraction: change file boundaries and data flow only.
After extraction: prove the same visual states and interactions before cleanup.
Forbidden in the same change: redesign, copy changes, new navigation, new backend behavior.
```

- [ ] **Step 7: Run GREEN validation**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts
python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py skills/android-compose-ui-patterns
python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py skills/android-compose-view-refactor
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

- [ ] **Step 8: Review and commit**

After a fresh reviewer approves both skill boundaries:

```bash
git add skills/android-compose-ui-patterns \
  skills/android-compose-view-refactor \
  mcp-server/test/portingSkills.test.ts
git commit -m "docs: add swiftui to compose implementation patterns"
```

### Task 4: Add Conditional Liquid Glass Translation

**Files:**
- Create: `skills/android-liquid-glass-porting/SKILL.md`
- Create: `skills/android-liquid-glass-porting/references/source-mapping.md`
- Create: `skills/android-liquid-glass-porting/references/rendering-tiers.md`
- Create: `skills/android-liquid-glass-porting/references/verification.md`
- Modify: `mcp-server/test/portingSkills.test.ts`

**Interfaces:**
- Consumes: SwiftUI source/evidence and the ordinary Compose patterns from Task
  3.
- Produces: a source-conditional app-level glass API, Android rendering tiers,
  and safe fallback/verification rules.

- [ ] **Step 1: Add the failing activation and fallback contract**

Append:

```typescript
it('keeps Liquid Glass conditional and provides a tonal fallback', () => {
  const skill = readSkill('android-liquid-glass-porting');
  for (const term of [
    'glassEffect', 'GlassEffectContainer', 'explicitly requests',
    'GlassSurface', 'GlassGroup', 'GlassButton', 'TonalFallback',
    'reduced motion', 'SF Symbols'
  ]) {
    expect(skill).toContain(term);
  }
  expect(skill).toContain('return to `android-compose-ui-patterns`');
  expectReferenceLinksToExist('android-liquid-glass-porting');
});
```

- [ ] **Step 2: Run RED**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts
```

Expected: FAIL because `android-liquid-glass-porting` is missing.

- [ ] **Step 3: Write the source activation map**

The first decision in `SKILL.md` must be:

```text
Activate only when source code/evidence contains glassEffect,
GlassEffectContainer, interactive/prominent glass, glassEffectID, glass unions
or morphing, or when the user explicitly requests Liquid Glass. Otherwise
return to `android-compose-ui-patterns`.
```

`source-mapping.md` must separate source intent from Android rendering and map
grouping, interaction, prominence, morph identity, tint, and fallback hierarchy.
The root skill must explicitly prohibit copying Apple frameworks, Apple fonts,
SF Symbols, and protected Apple design assets.

- [ ] **Step 4: Define a stable app-owned API and rendering tiers**

Include this compile-oriented API in `rendering-tiers.md`:

```kotlin
enum class GlassRenderingTier { Agsl, RenderEffect, TonalFallback }

@Composable
fun GlassSurface(
    modifier: Modifier = Modifier,
    interactive: Boolean = false,
    content: @Composable BoxScope.() -> Unit,
)

@Composable
fun GlassGroup(
    mergeDistance: Dp,
    content: @Composable () -> Unit,
)

@Composable
fun GlassButton(
    onClick: () -> Unit,
    prominent: Boolean = false,
    content: @Composable RowScope.() -> Unit,
)
```

Document three internal choices: supported AGSL shader treatment, supported
`RenderEffect` blur/tint/highlight treatment, and opaque-enough tonal material.
Capability failure, power limits, reduced transparency/motion, or illegible
contrast must select the fallback without changing the public API.

- [ ] **Step 5: Write focused visual and safety verification**

`verification.md` must require bright, dark, image, and video backgrounds when
the selected source slice needs them; active tier reporting; pressed/scroll
checks; grouped offscreen work; no independent blur on every scrolling item;
contrast and semantics checks; and a fallback screenshot. Full profiling is
explicitly deferred.

- [ ] **Step 6: Run GREEN validation, review, and commit**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts
python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py skills/android-liquid-glass-porting
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git add skills/android-liquid-glass-porting mcp-server/test/portingSkills.test.ts
git commit -m "docs: add conditional liquid glass porting skill"
```

Expected: validators pass and a fresh reviewer reports no Critical or Important
issues before commit.

### Task 5: Add The Port Router And Cooperative Plugin Contract

**Files:**
- Create: `skills/ios-to-android-port/SKILL.md`
- Create: `skills/ios-to-android-port/references/workflow.md`
- Create: `skills/ios-to-android-port/references/port-manifest.md`
- Create: `docs/porting/build-ios-apps-cooperation.md`
- Modify: `.codex-plugin/plugin.json`
- Modify: `README.md`
- Modify: `mcp-server/test/portingSkills.test.ts`

**Interfaces:**
- Consumes: Build iOS Apps evidence when installed, supplied screenshot fallback,
  the four Android skills from Tasks 2 through 4, and the existing 38 MCP tools.
- Produces: one public porting entry point, a lightweight manifest, accurate
  plugin discovery text, and a tested source/target ownership boundary.

- [ ] **Step 1: Add failing router and metadata contracts**

Append:

```typescript
it('routes one evidence-backed iOS-to-Android vertical slice', () => {
  const skill = readSkill('ios-to-android-port');
  for (const term of [
    'Build iOS Apps', 'supplied screenshots', 'outputDir', 'vertical slice',
    'android-project-scaffolding', 'android-compose-ui-patterns',
    'android-compose-view-refactor', 'android-liquid-glass-porting',
    'android_doctor', 'scaffold_compose_app', 'ensure_emulator',
    'assemble_debug', 'find_apk', 'install_apk', 'launch_app',
    'screenshot', 'dump_ui_hierarchy', 'swipe', 'intentional differences'
  ]) {
    expect(skill).toContain(term);
  }
  expectReferenceLinksToExist('ios-to-android-port');
});

it('advertises lean porting without claiming deferred tools', () => {
  const manifest = readFileSync(resolve(repositoryRoot, '.codex-plugin/plugin.json'), 'utf8');
  const readme = readFileSync(resolve(repositoryRoot, 'README.md'), 'utf8');
  expect(manifest).toContain('iOS-to-Android');
  expect(readme).toContain('Lean Porting Core');
  for (const deferred of [
    'compare_screenshots', 'record_screen', 'build_install_launch',
    'run_android_tests'
  ]) {
    expect(readme).not.toContain(`\`${deferred}\``);
  }
});
```

- [ ] **Step 2: Run RED**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts
```

Expected: FAIL because the router, cooperation doc, and plugin metadata are
missing.

- [ ] **Step 3: Write the top-level router**

Keep `SKILL.md` concise and route this exact sequence:

```text
source inventory
-> Build iOS Apps capture or supplied-screenshot fallback
-> app-owned/platform-owned split
-> outputDir port manifest
-> one vertical slice
-> Android doctor/project/session/emulator
-> Compose/refactor/conditional-glass implementation
-> build/install/launch
-> screenshot and fresh hierarchy
-> representative interaction and second evidence state
-> intentional-difference record
-> next slice only after evidence review
```

The skill must use current Android tool names only. It must not claim the
deferred Android tools `compare_screenshots`, `record_screen`, `snapshot_ui`,
`wait_for_ui`, `build_install_launch`, or `run_android_tests`.

- [ ] **Step 4: Define the lightweight port manifest**

`references/port-manifest.md` must give this complete template:

```yaml
portVersion: 1
portId: dokilabs-settings-detail
source:
  root: /absolute/path/to/frontend2/IOS
  evidenceMode: build-ios-apps # or supplied-screenshots
  device: iPhone simulator name
target:
  root: /absolute/path/to/temporary/android/project
  avdName: phase2_api36
  orientation: portrait
  locale: ko-KR
  theme: light
  fontScale: 1.0
slices:
  - id: settings-detail
    sourceFiles: []
    sourceStates:
      - id: settings-detail-initial
        artifact: /absolute/path/to/source-initial.png
      - id: settings-detail-scrolled
        artifact: /absolute/path/to/source-scrolled.png
    appOwned:
      layout: []
      color: []
      typography: []
      content: []
      motion: []
    platformOwned: []
    implementationFiles: []
    interactions: []
    liquidGlass: not-present # not-present | required | fallback
    verification:
      build: pending
      launch: pending
      initialArtifact: null
      interactedArtifact: null
      hierarchyArtifacts: []
    intentionalDifferences: []
```

The reference must say the default location is below session `outputDir` and
that product repositories receive no manifest unless the user asks.

- [ ] **Step 5: Document cooperative ownership and fallback**

`workflow.md` and `docs/porting/build-ios-apps-cooperation.md` must distinguish:

```text
Build iOS Apps installed:
SwiftUI source -> Simulator evidence -> port manifest -> Compose target -> Android evidence

Build iOS Apps unavailable:
SwiftUI source + supplied screenshots/state notes -> port manifest -> Compose target -> Android evidence
```

Build iOS Apps owns Xcode and Simulator operations. Build Android Apps owns
Compose, Gradle, ADB, emulator, Android evidence, and Android-native system
substitutions. Neither plugin silently edits the other platform.

- [ ] **Step 6: Update discovery text without changing the base version**

In `.codex-plugin/plugin.json`, retain `"version": "0.1.0"` until Task 7. Add
`ios-to-android`, `swiftui`, and `liquid-glass` keywords and describe native
Compose scaffolding plus evidence-backed iOS-to-Android porting. Do not claim
full product parity, automated pixel comparison, Play publishing, or WebRTC.

Rewrite the README opening around `Lean Porting Core`, list the five focused
skills and existing debugger/browser skills, document both new-project and
porting quick starts, retain Phase 1/2 compatibility history, and link the
cooperation doc.

- [ ] **Step 7: Run GREEN validation**

```bash
npm --prefix mcp-server test -- portingSkills.test.ts smoke.test.ts
npm --prefix mcp-server run build
for skill in ios-to-android-port android-project-scaffolding android-compose-ui-patterns android-compose-view-refactor android-liquid-glass-porting; do
  python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py "skills/$skill"
done
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git diff --check
```

Expected: all tests and validators pass, MCP smoke still reports exactly 38
tools, and the manifest remains at base version 0.1.0.

- [ ] **Step 8: Review and commit**

After a fresh reviewer confirms that every documented tool exists and deferred
capabilities are not claimed:

```bash
git add skills/ios-to-android-port \
  docs/porting/build-ios-apps-cooperation.md \
  .codex-plugin/plugin.json \
  README.md \
  mcp-server/test/portingSkills.test.ts
git commit -m "docs: add lean ios to android porting workflow"
```

### Task 6: Prove A Real Representative SwiftUI Port

**Files:**
- Create: `docs/porting/lean-porting-acceptance.md`
- Modify: `README.md`
- Runtime only, never commit: `.superpowers/acceptance/<run-id>/`
- Runtime only, never commit: temporary `LeanPortAcceptance` Android project

**Interfaces:**
- Consumes: Tasks 1 through 5, Build iOS Apps/XcodeBuildMCP, source
  `SettingsDetailView.swift`, source `AppTheme.swift`, source fixture data in
  `Models.swift`, and stopped AVD `phase2_api36`.
- Produces: source/target screenshots for initial and scrolled states, Android
  UI hierarchies, a port manifest, a concise reproducible acceptance report,
  and proof that `frontend2/AND` was unchanged.

- [ ] **Step 1: Record source-tree and device preconditions**

```bash
RUN_ID="$(date +%Y%m%d-%H%M%S)"
OUT="$PWD/.superpowers/acceptance/$RUN_ID"
TARGET="$(mktemp -d -t lean-port-acceptance.XXXXXX)"
mkdir -p "$OUT"
STATE_FILE="$PWD/.superpowers/acceptance/current.env"
printf 'RUN_ID=%q\nOUT=%q\nTARGET=%q\n' "$RUN_ID" "$OUT" "$TARGET" > "$STATE_FILE"
git -C /Users/johnhuh619/projects/sm-dokilabs-v2 status --porcelain=v1 --untracked-files=all -- frontend2/IOS > "$OUT/ios-before.txt"
git -C /Users/johnhuh619/projects/sm-dokilabs-v2 status --porcelain=v1 --untracked-files=all -- frontend2/AND > "$OUT/and-before.txt"
find /Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/IOS -type f -exec shasum -a 256 {} + | LC_ALL=C sort > "$OUT/ios-hashes-before.txt"
find /Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/AND -type f -exec shasum -a 256 {} + | LC_ALL=C sort > "$OUT/and-hashes-before.txt"
adb devices -l > "$OUT/adb-before.txt"
pgrep -af 'emulator.*phase2_api36' > "$OUT/emulator-before.txt" || true
```

Expected: `phase2_api36` is absent from ADB/process output. Existing source-tree
changes are allowed but become immutable acceptance baselines. Every later
shell block begins with
`source "$PWD/.superpowers/acceptance/current.env"` so all commands reuse the
same isolated run.

- [ ] **Step 2: Capture the read-only iOS reference states**

Invoke `build-ios-apps:ios-simulator-browser` or
`build-ios-apps:ios-debugger-agent`. Call `session_show_defaults` before the
first iOS build. Use the existing `#Preview` in:

```text
/Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/IOS/dokilabs/Views/SettingsDetailView.swift
```

and read tokens/data from:

```text
/Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/IOS/dokilabs/Theme/AppTheme.swift
/Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/IOS/dokilabs/Models/Models.swift
```

Capture portrait, light-theme, Korean-locale screenshots for the initial top and
one upward-scroll state. Call the XcodeBuildMCP `screenshot` tool with
`returnFormat: "path"`, then copy each returned path to
`$OUT/source-initial.png` and `$OUT/source-scrolled.png`. If focused preview
rendering is unavailable, launch the existing app, continue as guest, navigate
to Settings Detail, and capture the same states. Do not edit iOS source to
create a test route.

- [ ] **Step 3: Scaffold the isolated target through the new handler**

```bash
source "$PWD/.superpowers/acceptance/current.env"
PLUGIN_ROOT="$PWD" TARGET_ROOT="$TARGET" node --input-type=module <<'NODE'
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const root = process.env.PLUGIN_ROOT;
const target = process.env.TARGET_ROOT;
if (!root || !target) throw new Error('PLUGIN_ROOT and TARGET_ROOT are required');
const handlers = await import(pathToFileURL(resolve(root, 'mcp-server/dist/tools/handlers.js')).href);
const result = await handlers.handleScaffoldComposeApp({
  destination: target,
  projectName: 'LeanPortAcceptance',
  applicationId: 'com.dokilabs.portacceptance',
  packageName: 'com.dokilabs.portacceptance'
});
const payload = JSON.parse(result.content[0].text);
if (!payload.ok) throw new Error(JSON.stringify(payload));
console.log(JSON.stringify(payload, null, 2));
NODE
```

Expected: the exact 17-file scaffold is created only in `$TARGET`.

- [ ] **Step 4: Use the new skills to port the selected slice**

Follow `ios-to-android-port`, `android-compose-ui-patterns`, and
`android-compose-view-refactor` from source, writing the port manifest to
`$OUT/port-manifest.yaml`. Implement only `SettingsDetailView` and its scroll
interaction in the temporary project.

The target must reproduce these source-owned facts:

```text
Header: 설정 / 로그아웃
Sections: 알림 및 계정, 지원, 앱 정보
Rows: 알림 설정, 계정 설정, 개인정보 보호, 차단 목록,
      공지사항, 고객센터, 언어, 앱 정보, 약관 및 정책
Colors: #F8F9FB background, white surface, #07080A primary,
        #7C8590 secondary, #E8EDF0 border, #F7F8FA muted fill
Shape: 16 dp-equivalent row corners, circular icon wells, visible borders
Behavior: vertically scrollable list with semantic row labels and Android back
Liquid Glass: not-present
```

Do not introduce networking, authentication, navigation beyond a no-op back
event, or Apple-owned icons. Add the BOM-managed
`androidx.compose.material:material-icons-extended` dependency only to the
temporary target, use Material equivalents, and document substitutions in the
manifest.

- [ ] **Step 5: Generate the temporary same-process Android runner**

Load the persisted paths, then write `$OUT/android-acceptance.mjs` with the
following exact content:

```bash
source "$PWD/.superpowers/acceptance/current.env"
```

```javascript
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const pluginRoot = process.env.PLUGIN_ROOT;
const targetRoot = process.env.TARGET_ROOT;
const outputDir = process.env.OUTPUT_DIR;
const avdName = process.env.AVD_NAME;
const applicationId = 'com.dokilabs.portacceptance';
if (!pluginRoot || !targetRoot || !outputDir || !avdName) {
  throw new Error('PLUGIN_ROOT, TARGET_ROOT, OUTPUT_DIR, and AVD_NAME are required');
}

const handlers = await import(
  pathToFileURL(resolve(pluginRoot, 'mcp-server/dist/tools/handlers.js')).href
);
const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
const parse = (result) => JSON.parse(result.content[0].text);
const requireOk = async (label, operation) => {
  const value = parse(await operation());
  if (!value.ok) throw new Error(`${label}: ${JSON.stringify(value)}`);
  console.log(`${label}: PASS`);
  return value;
};

await mkdir(outputDir, { recursive: true });
let started;
try {
  await requireOk('doctor', () => handlers.handleAndroidDoctor({}));
  await requireOk('session', () => handlers.handleSetSessionDefaults({
    cwd: targetRoot,
    module: 'app',
    variant: 'debug',
    applicationId,
    avdName,
    outputDir
  }));
  started = await requireOk('emulator', () => handlers.handleEnsureEmulator({
    avdName,
    headless: true,
    timeoutMs: 240000
  }));
  if (!started.owned || started.state !== 'ready' || !started.deviceId) {
    throw new Error(`emulator ownership/readiness mismatch: ${JSON.stringify(started)}`);
  }

  const deviceId = started.deviceId;
  await requireOk('build', () => handlers.handleAssembleDebug({ cwd: targetRoot, module: 'app' }));
  const artifacts = await requireOk('apk', () => handlers.handleFindApk({
    cwd: targetRoot,
    module: 'app',
    variant: 'debug'
  }));
  if (!Array.isArray(artifacts.apks) || artifacts.apks.length !== 1) {
    throw new Error(`expected one APK: ${JSON.stringify(artifacts)}`);
  }
  await requireOk('install', () => handlers.handleInstallApk({
    deviceId,
    apkPath: artifacts.apks[0]
  }));
  await requireOk('launch', () => handlers.handleLaunchApp({ deviceId, packageName: applicationId }));
  await delay(2000);
  await requireOk('initial-screenshot', () => handlers.handleScreenshot({
    deviceId,
    outputPath: resolve(outputDir, 'target-initial.png')
  }));
  await requireOk('initial-hierarchy', () => handlers.handleDumpUiHierarchy({
    deviceId,
    outputPath: resolve(outputDir, 'target-initial.xml')
  }));
  await requireOk('scroll', () => handlers.handleSwipe({
    deviceId,
    x1: 540,
    y1: 1700,
    x2: 540,
    y2: 500,
    durationMs: 450
  }));
  await delay(750);
  await requireOk('scrolled-screenshot', () => handlers.handleScreenshot({
    deviceId,
    outputPath: resolve(outputDir, 'target-scrolled.png')
  }));
  await requireOk('scrolled-hierarchy', () => handlers.handleDumpUiHierarchy({
    deviceId,
    outputPath: resolve(outputDir, 'target-scrolled.xml')
  }));
  await requireOk('logcat', () => handlers.handleCaptureLogcat({
    deviceId,
    packageName: applicationId,
    lines: 200
  }));
} finally {
  await handlers.handleClearSessionDefaults();
  if (started?.ok && started.owned) {
    const stopped = parse(await handlers.handleStopEmulator({ avdName }));
    if (!stopped.ok || stopped.state !== 'stopped') {
      throw new Error(`cleanup: ${JSON.stringify(stopped)}`);
    }
    console.log('cleanup: PASS');
  }
}
```

- [ ] **Step 6: Run Android acceptance and inspect evidence**

```bash
source "$PWD/.superpowers/acceptance/current.env"
PLUGIN_ROOT="$PWD" \
TARGET_ROOT="$TARGET" \
OUTPUT_DIR="$OUT" \
AVD_NAME=phase2_api36 \
node "$OUT/android-acceptance.mjs"
```

Expected: doctor, session, emulator, build, APK, install, launch, screenshots,
hierarchies, scroll, logcat, and cleanup all print `PASS`.

Use `view_image` on the four PNGs. Confirm the initial and scrolled target states
match source structure, spacing, color, typography hierarchy, content, and
interaction intent. Exact iOS system font glyph metrics, status/navigation bars,
and Android-native back behavior are documented differences, not failures.

- [ ] **Step 7: Prove source safety and write the acceptance report**

```bash
source "$PWD/.superpowers/acceptance/current.env"
git -C /Users/johnhuh619/projects/sm-dokilabs-v2 status --porcelain=v1 --untracked-files=all -- frontend2/IOS > "$OUT/ios-after.txt"
git -C /Users/johnhuh619/projects/sm-dokilabs-v2 status --porcelain=v1 --untracked-files=all -- frontend2/AND > "$OUT/and-after.txt"
find /Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/IOS -type f -exec shasum -a 256 {} + | LC_ALL=C sort > "$OUT/ios-hashes-after.txt"
find /Users/johnhuh619/projects/sm-dokilabs-v2/frontend2/AND -type f -exec shasum -a 256 {} + | LC_ALL=C sort > "$OUT/and-hashes-after.txt"
cmp "$OUT/ios-before.txt" "$OUT/ios-after.txt"
cmp "$OUT/and-before.txt" "$OUT/and-after.txt"
cmp "$OUT/ios-hashes-before.txt" "$OUT/ios-hashes-after.txt"
cmp "$OUT/and-hashes-before.txt" "$OUT/and-hashes-after.txt"
adb devices -l > "$OUT/adb-after.txt"
pgrep -af 'emulator.*phase2_api36' > "$OUT/emulator-after.txt" || true
```

Expected: all four `cmp` calls pass, the AVD is absent, and no plugin-owned
process remains.

Create `docs/porting/lean-porting-acceptance.md` with date, source files, source
state IDs, AVD, target package, commands, PASS/FAIL checklist, intentional
differences, and the relative evidence directory
`.superpowers/acceptance/<run-id>`. Do not embed machine-generated screenshots
or the temporary Android project in Git. Add a README link to the report.

- [ ] **Step 8: Run full verification, review, and commit**

```bash
npm --prefix mcp-server test
npm --prefix mcp-server run build
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git diff --check
git add docs/porting/lean-porting-acceptance.md README.md
git commit -m "test: prove lean ios to android porting workflow"
```

Expected: a fresh reviewer confirms the evidence supports every PASS claim and
no Critical or Important finding remains.

### Task 7: Verify, Cache-Bust, And Reinstall The Plugin

**Files:**
- Modify only through the official helper: `.codex-plugin/plugin.json`
- Create through the official helper when absent:
  `~/.agents/plugins/marketplace.json`
- Create only after source verification when absent:
  `/Users/johnhuh619/plugins/build-android-apps` symlink to the main checkout
- Do not edit marketplace state by hand.

**Interfaces:**
- Consumes: all committed Tasks 1 through 6, successful live evidence, the
  plugin-creator cachebuster helpers, the verified main checkout, and the
  optional default personal marketplace.
- Produces: a validated cache-busted plugin, a default personal marketplace
  entry, and a global installation ready for a fresh Codex task.

- [ ] **Step 1: Invoke completion and plugin workflows**

Invoke `superpowers:verification-before-completion` and `plugin-creator`. Do not
mutate the manifest or installation before reading their current instructions.

- [ ] **Step 2: Run the complete static gate from locked dependencies**

```bash
npm --prefix mcp-server ci
npm --prefix mcp-server test
npm --prefix mcp-server run build
for skill in ios-to-android-port android-project-scaffolding android-compose-ui-patterns android-compose-view-refactor android-liquid-glass-porting; do
  python3 ~/.codex/skills/.system/skill-creator/scripts/quick_validate.py "skills/$skill"
done
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git diff --check
```

Expected: every MCP and skill test passes, TypeScript builds, the plugin
validates, and the registry remains exactly 38 tools.

- [ ] **Step 3: Verify live cleanup and acceptance evidence**

```bash
adb devices -l
pgrep -af 'emulator.*phase2_api36' || true
pgrep -af 'adb.*logcat|androidbuildmcp|android-acceptance.mjs' || true
test -f docs/porting/lean-porting-acceptance.md
```

Expected: no plugin-owned acceptance process remains and the report records all
required evidence.

- [ ] **Step 4: Cache-bust and commit the verified worktree source**

```bash
python3 ~/.codex/skills/.system/plugin-creator/scripts/update_plugin_cachebuster.py "$PWD"
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git diff --check
git add .codex-plugin/plugin.json
git commit -m "chore: refresh build android apps plugin"
```

Expected: only the manifest version suffix changes and the commit succeeds.

- [ ] **Step 5: Complete the whole-branch review, then fast-forward**

Generate a review package from the branch merge base through the cachebuster
commit and dispatch the final reviewer using the most capable available model.
Resolve every Critical and Important finding with one fix agent, rerun covering
tests, regenerate the package, and obtain a clean re-review.

Only after that review is clean, invoke
`superpowers:finishing-a-development-branch` and select the already-approved
local integration path. Then run:

```bash
git -C /Users/johnhuh619/plugins/android-builder-plugin status --short
git -C /Users/johnhuh619/plugins/android-builder-plugin merge --ff-only codex/porting-ready-implementation
npm --prefix /Users/johnhuh619/plugins/android-builder-plugin/mcp-server ci
npm --prefix /Users/johnhuh619/plugins/android-builder-plugin/mcp-server run build
```

Expected: the main checkout has no tracked local changes, user-owned untracked
`.codex/` remains untouched, the merge is a strict fast-forward, and the exact
marketplace source has a freshly built `mcp-server/dist/index.js`. If it is not
fast-forwardable, stop and use the branch-completion skill to present the
conflict instead of forcing integration.

- [ ] **Step 6: Create the default personal marketplace entry when absent**

```bash
SOURCE=/Users/johnhuh619/plugins/android-builder-plugin
ALIAS=/Users/johnhuh619/plugins/build-android-apps
if test -L "$ALIAS"; then
  test "$(readlink "$ALIAS")" = "$SOURCE"
elif test -e "$ALIAS"; then
  echo "LOCAL_MARKETPLACE_SOURCE_MISMATCH: $ALIAS is not the expected symlink" >&2
  exit 1
else
  ln -s "$SOURCE" "$ALIAS"
fi

ENTRY_EXISTS="$(python3 - <<'PY'
import json
from pathlib import Path

path = Path.home() / '.agents' / 'plugins' / 'marketplace.json'
if not path.exists():
    print('no')
else:
    payload = json.loads(path.read_text())
    print('yes' if any(item.get('name') == 'build-android-apps' for item in payload.get('plugins', [])) else 'no')
PY
)"

if test "$ENTRY_EXISTS" != yes; then
  SEED_DIR="$(mktemp -d -t build-android-marketplace.XXXXXX)"
  python3 ~/.codex/skills/.system/plugin-creator/scripts/create_basic_plugin.py \
    build-android-apps \
    --path "$SEED_DIR" \
    --with-marketplace \
    --category "Developer Tools"
  rm -rf "$SEED_DIR"
fi

MARKETPLACE_NAME="$(python3 ~/.codex/skills/.system/plugin-creator/scripts/read_marketplace_name.py)"
test "$MARKETPLACE_NAME" = personal
```

Expected: the stable alias resolves to the verified main checkout and the
official helper creates or extends the default personal marketplace only when
the expected entry is absent. Never hand-edit the JSON. If the expected alias
already exists with a different target, stop with
`LOCAL_MARKETPLACE_SOURCE_MISMATCH`.

- [ ] **Step 7: Install and verify from the personal marketplace**

```bash
MARKETPLACE_NAME="$(python3 ~/.codex/skills/.system/plugin-creator/scripts/read_marketplace_name.py)"
codex plugin add "build-android-apps@${MARKETPLACE_NAME}"
codex plugin list
python3 ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py \
  /Users/johnhuh619/plugins/build-android-apps
```

Expected: `build-android-apps@personal` is installed and enabled, its source
path resolves through the stable alias to the verified main checkout, and
plugin validation passes.

- [ ] **Step 8: Final independent review and evidence summary**

Require a fresh reviewer to verify:

```text
[ ] exactly 38 MCP tools remain registered
[ ] all five lean skills validate and all reference links resolve
[ ] new Android app scaffolding builds from an empty target
[ ] owned emulator live boot/stop passed without wipe
[ ] SettingsDetailView source was read-only
[ ] frontend2/AND status is byte-for-byte unchanged
[ ] temporary Android target built, launched, scrolled, and produced evidence
[ ] intentional iOS/Android differences are recorded
[ ] no deferred capability is claimed as implemented
[ ] cachebuster and local reinstall succeeded
```

Only after every item is checked may the branch be declared complete. A newly
opened Codex task is required to observe the refreshed installed skill/tool
inventory; the source and installation are still fully verified in this task.

## Execution Order

Execute Tasks 1 through 7 sequentially. Task 5 references every specialist
skill, Task 6 consumes the complete source workflow, and Task 7 mutates the
installed plugin only after all source and live gates pass.

## Expected Commit Series

```text
fix: bind android emulator ownership and reset safety
docs: add safe android project scaffolding skill
docs: add swiftui to compose implementation patterns
docs: add conditional liquid glass porting skill
docs: add lean ios to android porting workflow
test: prove lean ios to android porting workflow
chore: refresh build android apps plugin
```
