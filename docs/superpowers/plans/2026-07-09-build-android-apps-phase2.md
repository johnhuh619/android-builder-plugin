# Build Android Apps Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Phase 2 of the `build-android-apps` Codex plugin: richer Jetpack Compose guidance and a managed browser-visible Android device mirror that works from Codex without relying on unmanaged external windows.

**Architecture:** Keep the Phase 1 Gradle/ADB/debugger core intact. Add focused MCP modules for display-size parsing, binary screencap capture, and managed HTTP mirror sessions, then expose those sessions through explicit `start_browser_mirror`, `stop_browser_mirror`, and `get_browser_mirror_status` tools. Expand the Compose and emulator-browser skills so agents know when to use the new mirror and when to fall back to screenshots plus UIAutomator hierarchy.

**Tech Stack:** Codex plugin skills, Node.js 20+, TypeScript, Vitest, MCP TypeScript SDK, Android SDK platform-tools/ADB, browser-served HTML/JavaScript, Jetpack Compose semantics guidance.

## Global Constraints

- Approved design spec: `docs/superpowers/specs/2026-07-09-build-android-apps-phase2-design.md`.
- Keep the Phase 1 Gradle, ADB, logcat, screenshot, and UIAutomator tools intact.
- Use ADB `exec-out screencap -p` as the first browser mirror frame provider.
- Keep browser mirror sessions explicit and MCP-owned through start/status/stop tools.
- Do not add `scrcpy`, WebRTC, video encoding, or other high-FPS streaming dependencies in Phase 2.
- Do not implement Perfetto, Macrobenchmark, Baseline Profile, LeakCanary heap analysis, release signing automation, React Native, Flutter, Kotlin Multiplatform, npm publishing, or plugin distribution packaging in Phase 2.
- Preserve the existing Node.js 20+, TypeScript, Vitest, MCP TypeScript SDK, and Android SDK platform-tools/ADB stack.
- Return structured JSON through the existing result helpers for expected failures.
- Static tests must not require a connected Android device or emulator.

---

## Scope

Phase 2 delivers two working surfaces:

- Compose implementation guidance through `skills/android-compose-ui-patterns/SKILL.md`.
- Browser-visible Android mirroring through the MCP server and `skills/android-emulator-browser/SKILL.md`.

The first mirror implementation uses ADB `exec-out screencap -p` served through a plugin-local HTTP server. This is intentionally lightweight and browser-native. The implementation keeps a provider boundary so a future `scrcpy`, WebRTC, or video-stream provider can replace the frame source without changing the MCP tool contract.

Phase 2 does not implement Perfetto, Macrobenchmark, LeakCanary heap analysis, release signing automation, KMP, React Native, Flutter, or npm packaging.

## File Structure

Create or modify these files:

- Modify: `skills/android-compose-ui-patterns/SKILL.md`  
  Replace the Phase 1 expansion note with actionable Compose workflow guidance.
- Modify: `skills/android-emulator-browser/SKILL.md`  
  Replace the Phase 1 expansion note with mirror start/inspect/stop workflow guidance.
- Create: `mcp-server/src/android/display.ts`  
  Parse `adb shell wm size` output and map browser click coordinates to device coordinates.
- Create: `mcp-server/src/android/screencap.ts`  
  Capture PNG frames from ADB as binary data.
- Create: `mcp-server/src/mirror/browserMirror.ts`  
  Own managed HTTP mirror sessions, HTML rendering, frame serving, click forwarding, and shutdown.
- Modify: `mcp-server/src/tools/handlers.ts`  
  Add thin MCP handlers for browser mirror session tools.
- Modify: `mcp-server/src/index.ts`  
  Register browser mirror MCP tools.
- Create: `mcp-server/test/display.test.ts`  
  Cover display-size parsing and coordinate mapping.
- Create: `mcp-server/test/screencap.test.ts`  
  Cover screencap command argument construction and binary success/failure behavior with fake spawns.
- Create: `mcp-server/test/browserMirror.test.ts`  
  Cover mirror session lifecycle, duplicate session rejection, status output, and click mapping.
- Modify: `README.md`  
  Add Phase 2 verification and live smoke instructions.
- Modify: `docs/handoff/2026-07-09-host-handoff.md`  
  Add Mac Phase 2 continuation notes.
- Modify: `docs/superpowers/specs/2026-07-07-build-android-apps-design.md`  
  Record the Phase 2 mirror strategy decision.
- Modify: `docs/superpowers/specs/2026-07-07-build-android-apps-rationale.md`  
  Explain why the first browser mirror uses ADB screenshots instead of a heavier video dependency.

---

### Task 1: Phase 2 Branch And Baseline Verification

**Files:**
- No source files changed in this task.

- [ ] **Step 1: Start from the uploaded Phase 1 branch**

Run on the development machine:

```bash
cd ~/plugins/build-android-apps
git fetch origin
git checkout phase1-debugger-core
git pull --ff-only
git checkout -b phase2-compose-browser-mirror
```

Expected:

```text
Switched to a new branch 'phase2-compose-browser-mirror'
```

- [ ] **Step 2: Verify the Phase 1 baseline**

Run:

```bash
npm --prefix mcp-server install
npm --prefix mcp-server test
npm --prefix mcp-server run build
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git status --short
```

Expected:

```text
Vitest reports all tests passing.
TypeScript build exits 0.
Plugin validation passed.
git status --short prints no tracked changes.
```

- [ ] **Step 3: Commit only if the environment changes tracked files**

If `package-lock.json` changes because npm normalizes metadata on the new machine, inspect it:

```bash
git diff -- mcp-server/package-lock.json
```

If the diff is only npm metadata normalization, commit it separately:

```bash
git add mcp-server/package-lock.json
git commit -m "chore: normalize npm lockfile on mac"
```

If no tracked files changed, do not create a commit.

---

### Task 2: Expand Compose UI Skill

**Files:**
- Modify: `skills/android-compose-ui-patterns/SKILL.md`

- [ ] **Step 1: Replace the Compose skill with actionable guidance**

Replace `skills/android-compose-ui-patterns/SKILL.md` with:

```markdown
---
name: android-compose-ui-patterns
description: Build and refactor Jetpack Compose UI with state, navigation, effects, theming, accessibility, previews, lists, forms, and automation-friendly semantics guidance.
---

# Android Compose UI Patterns

Use this skill when implementing, reviewing, or refactoring Native Android UI built with Jetpack Compose.

## Default Workflow

1. Read nearby composables, state holders, navigation setup, theme files, and existing preview patterns before proposing changes.
2. Identify the screen state owner: caller state, `ViewModel`, repository-backed state, or local ephemeral state.
3. Keep composables small enough that state inputs, events, and visual output are obvious.
4. Put one-off side effects in lifecycle-aware APIs such as `LaunchedEffect`, `DisposableEffect`, `rememberUpdatedState`, or `viewModelScope`.
5. Preserve existing Material version and app theme conventions.
6. Add accessibility semantics for controls, images, tabs, lists, form fields, and error states.
7. Add stable automation handles when useful: visible text, `contentDescription`, or `Modifier.testTag`.
8. When external UIAutomator access needs test tags, recommend `Modifier.semantics { testTagsAsResourceId = true }` at an appropriate root.
9. Prefer previews for reusable components and screens with deterministic sample state.
10. Use `android-debugger-agent` or `android-emulator-browser` for runtime verification.

## State And Events

- Prefer unidirectional data flow: state flows down, events flow up.
- Keep screen state in immutable data classes when the screen has loading, content, empty, and error states.
- Keep transient UI state local when it does not need process survival or business logic.
- Avoid passing `NavController` through leaf composables; pass event lambdas instead.
- Avoid launching coroutines directly from composable bodies.

## Navigation

- Keep route construction centralized.
- Prefer typed route helpers when the project already uses them.
- Keep screen composables independent from navigation framework details.
- Verify deep links and back behavior when navigation changes.

## Effects

- Use `LaunchedEffect(key)` for lifecycle-bound work triggered by stable keys.
- Use `DisposableEffect(key)` when registering listeners or callbacks that need cleanup.
- Use `rememberUpdatedState` when a long-lived effect needs the latest callback.
- Do not use `GlobalScope`.

## Lists And Forms

- Provide stable keys for lazy list items when item identity exists.
- Keep expensive item formatting outside item lambdas when possible.
- Preserve scroll state when the surrounding screen state changes.
- Put validation state next to the field model.
- Expose error text to accessibility services.

## Accessibility And Automation Semantics

- Interactive icons need `contentDescription` unless the surrounding text already labels the action.
- Decorative images should use `contentDescription = null`.
- Merge semantics only when it improves the accessibility focus model.
- Do not hide important state from semantics.
- For UIAutomator-based black-box automation, visible text and content descriptions are the most reliable handles.
- `Modifier.testTag` becomes useful to external automation only when test tags are exposed as resource ids.

## Runtime Verification

Use this sequence after a Compose UI change:

1. Build with `assemble_debug`.
2. Install and launch with `android-debugger-agent`.
3. Start a browser mirror with `android-emulator-browser` when visual iteration matters.
4. Capture `screenshot` and `dump_ui_hierarchy` when checking accessibility or automation handles.
5. If a Compose element is visible but missing from hierarchy, inspect semantics exposure before changing tap coordinates.

## Output Expectations

When reporting Compose work, include:

- Files changed.
- State ownership decision.
- Navigation or side-effect changes.
- Accessibility and automation handles added or preserved.
- Verification commands and artifacts.
```

- [ ] **Step 2: Validate plugin metadata still loads**

Run:

```bash
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Expected:

```text
Plugin validation passed
```

- [ ] **Step 3: Commit Compose skill expansion**

Run:

```bash
git add skills/android-compose-ui-patterns/SKILL.md
git commit -m "docs: expand compose ui skill"
```

---

### Task 3: Add Display Parsing And Coordinate Mapping

**Files:**
- Create: `mcp-server/src/android/display.ts`
- Create: `mcp-server/test/display.test.ts`

- [ ] **Step 1: Write display parser tests**

Create `mcp-server/test/display.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { mapBrowserPointToDevice, parseWmSize } from '../src/android/display.js';

describe('parseWmSize', () => {
  it('parses physical size output', () => {
    expect(parseWmSize('Physical size: 1080x2400\n')).toEqual({ width: 1080, height: 2400 });
  });

  it('prefers override size when present', () => {
    expect(parseWmSize('Physical size: 1440x3120\nOverride size: 1080x2340\n')).toEqual({
      width: 1080,
      height: 2340
    });
  });

  it('throws on unrecognized output', () => {
    expect(() => parseWmSize('size unavailable')).toThrow('Unable to parse Android display size');
  });
});

describe('mapBrowserPointToDevice', () => {
  it('maps displayed image coordinates to device pixels', () => {
    expect(
      mapBrowserPointToDevice({
        clientX: 150,
        clientY: 240,
        elementLeft: 50,
        elementTop: 40,
        elementWidth: 200,
        elementHeight: 400,
        deviceWidth: 1080,
        deviceHeight: 2400
      })
    ).toEqual({ x: 540, y: 1200 });
  });

  it('clamps coordinates inside the device bounds', () => {
    expect(
      mapBrowserPointToDevice({
        clientX: -20,
        clientY: 9999,
        elementLeft: 0,
        elementTop: 0,
        elementWidth: 200,
        elementHeight: 400,
        deviceWidth: 1080,
        deviceHeight: 2400
      })
    ).toEqual({ x: 0, y: 2399 });
  });
});
```

- [ ] **Step 2: Run the failing parser tests**

Run:

```bash
npm --prefix mcp-server test -- display.test.ts
```

Expected: failure because `mcp-server/src/android/display.ts` does not exist.

- [ ] **Step 3: Add display parser implementation**

Create `mcp-server/src/android/display.ts`:

```typescript
export interface DisplaySize {
  width: number;
  height: number;
}

export interface BrowserPoint {
  clientX: number;
  clientY: number;
  elementLeft: number;
  elementTop: number;
  elementWidth: number;
  elementHeight: number;
  deviceWidth: number;
  deviceHeight: number;
}

export function parseWmSize(output: string): DisplaySize {
  const matches = [...output.matchAll(/(?:Physical|Override) size:\s*(\d+)x(\d+)/g)];
  const selected = matches.at(-1);

  if (!selected) {
    throw new Error('Unable to parse Android display size from adb shell wm size output.');
  }

  return {
    width: Number(selected[1]),
    height: Number(selected[2])
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function mapBrowserPointToDevice(point: BrowserPoint): { x: number; y: number } {
  if (point.elementWidth <= 0 || point.elementHeight <= 0) {
    throw new Error('Browser mirror element dimensions must be positive.');
  }

  const relativeX = clamp((point.clientX - point.elementLeft) / point.elementWidth, 0, 1);
  const relativeY = clamp((point.clientY - point.elementTop) / point.elementHeight, 0, 1);

  return {
    x: clamp(Math.round(relativeX * point.deviceWidth), 0, point.deviceWidth - 1),
    y: clamp(Math.round(relativeY * point.deviceHeight), 0, point.deviceHeight - 1)
  };
}
```

- [ ] **Step 4: Run parser tests**

Run:

```bash
npm --prefix mcp-server test -- display.test.ts
```

Expected: `display.test.ts` passes.

- [ ] **Step 5: Commit display helpers**

Run:

```bash
git add mcp-server/src/android/display.ts mcp-server/test/display.test.ts
git commit -m "feat: add android display mapping helpers"
```

---

### Task 4: Add Binary Screencap Capture

**Files:**
- Create: `mcp-server/src/android/screencap.ts`
- Create: `mcp-server/test/screencap.test.ts`

- [ ] **Step 1: Write screencap tests**

Create `mcp-server/test/screencap.test.ts`:

```typescript
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { buildScreencapArgs, captureScreencapPng, type BinarySpawnProcess } from '../src/android/screencap.js';

function fakeSpawn(stdoutChunks: Buffer[], stderrChunks: Buffer[], closeCode: number): BinarySpawnProcess {
  return () => {
    const child = new EventEmitter() as ReturnType<BinarySpawnProcess>;
    child.stdout = Readable.from(stdoutChunks);
    child.stderr = Readable.from(stderrChunks);
    child.kill = () => true;
    queueMicrotask(() => child.emit('close', closeCode, null));
    return child;
  };
}

describe('buildScreencapArgs', () => {
  it('builds adb exec-out screencap args', () => {
    expect(buildScreencapArgs('emulator-5554')).toEqual(['-s', 'emulator-5554', 'exec-out', 'screencap', '-p']);
  });
});

describe('captureScreencapPng', () => {
  it('returns PNG bytes on success', async () => {
    const result = await captureScreencapPng('adb', 'emulator-5554', fakeSpawn([Buffer.from([0x89, 0x50])], [], 0));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect([...result.bytes]).toEqual([0x89, 0x50]);
    }
  });

  it('returns failure output when adb exits non-zero', async () => {
    const result = await captureScreencapPng('adb', 'emulator-5554', fakeSpawn([], [Buffer.from('device offline')], 1));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.classification).toBe('COMMAND_FAILED');
      expect(result.stderrTail).toContain('device offline');
    }
  });
});
```

- [ ] **Step 2: Run the failing screencap tests**

Run:

```bash
npm --prefix mcp-server test -- screencap.test.ts
```

Expected: failure because `mcp-server/src/android/screencap.ts` does not exist.

- [ ] **Step 3: Add binary screencap implementation**

Create `mcp-server/src/android/screencap.ts`:

```typescript
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fail, ok, type Failure } from '../shared/result.js';

export type BinarySpawnProcess = (
  file: string,
  args: string[],
  options: { shell: false; windowsHide: true }
) => ChildProcessWithoutNullStreams;

export interface BinarySuccess {
  ok: true;
  bytes: Buffer;
}

export type BinaryResult = BinarySuccess | Failure;

export function buildScreencapArgs(deviceId: string): string[] {
  return ['-s', deviceId, 'exec-out', 'screencap', '-p'];
}

function appendLimited(chunks: Buffer[], chunk: Buffer, maxBytes: number): void {
  chunks.push(chunk);
  let size = chunks.reduce((total, item) => total + item.byteLength, 0);
  while (size > maxBytes && chunks.length > 0) {
    const removed = chunks.shift();
    size -= removed?.byteLength ?? 0;
  }
}

export async function captureScreencapPng(
  adbExecutable: string,
  deviceId: string,
  spawnProcess: BinarySpawnProcess = spawn
): Promise<BinaryResult> {
  const args = buildScreencapArgs(deviceId);
  const command = [adbExecutable, ...args].join(' ');

  return await new Promise<BinaryResult>((resolve) => {
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const settle = (result: BinaryResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnProcess(adbExecutable, args, { shell: false, windowsHide: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      settle(fail('COMMAND_FAILED', command, null, '', message));
      return;
    }

    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      settle(fail('COMMAND_TIMEOUT', command, null, '', 'Timed out capturing Android screencap.'));
    }, 30_000);

    child.stdout.on('data', (chunk: Buffer) => appendLimited(stdoutChunks, chunk, 8_000_000));
    child.stderr.on('data', (chunk: Buffer) => appendLimited(stderrChunks, chunk, 256_000));
    child.once('error', (error) => {
      clearTimeout(timeout);
      settle(fail('COMMAND_FAILED', command, null, '', error.message));
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      const bytes = Buffer.concat(stdoutChunks);
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      if (code === 0 && bytes.length > 0) {
        settle(ok({ bytes }));
        return;
      }
      settle(fail('COMMAND_FAILED', command, code, '', stderr || 'adb screencap returned no PNG bytes.'));
    });
  });
}
```

- [ ] **Step 4: Run screencap tests**

Run:

```bash
npm --prefix mcp-server test -- screencap.test.ts
```

Expected: `screencap.test.ts` passes.

- [ ] **Step 5: Commit screencap capture**

Run:

```bash
git add mcp-server/src/android/screencap.ts mcp-server/test/screencap.test.ts
git commit -m "feat: add binary android screencap capture"
```

---

### Task 5: Add Managed Browser Mirror Sessions

**Files:**
- Create: `mcp-server/src/mirror/browserMirror.ts`
- Create: `mcp-server/test/browserMirror.test.ts`

- [ ] **Step 1: Write mirror session tests**

Create `mcp-server/test/browserMirror.test.ts`:

```typescript
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildMirrorHtml,
  getBrowserMirrorStatus,
  resetBrowserMirrorSessionsForTests,
  startBrowserMirror,
  stopBrowserMirror
} from '../src/mirror/browserMirror.js';

afterEach(async () => {
  await resetBrowserMirrorSessionsForTests();
});

describe('buildMirrorHtml', () => {
  it('renders a browser page with frame polling and click forwarding', () => {
    const html = buildMirrorHtml({ sessionId: 'demo', frameIntervalMs: 750 });
    expect(html).toContain('/frame.png?ts=');
    expect(html).toContain('/tap');
    expect(html).toContain('demo');
  });
});

describe('browser mirror sessions', () => {
  it('starts, reports, and stops a session', async () => {
    const started = await startBrowserMirror({
      sessionId: 'mirror-a',
      deviceId: 'emulator-5554',
      host: '127.0.0.1',
      port: 0,
      frameIntervalMs: 1_000
    });

    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.url).toContain('http://127.0.0.1:');

    const status = getBrowserMirrorStatus('mirror-a');
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.session.deviceId).toBe('emulator-5554');
      expect(status.session.frameIntervalMs).toBe(1_000);
    }

    const stopped = await stopBrowserMirror('mirror-a');
    expect(stopped.ok).toBe(true);
  });

  it('rejects duplicate session ids', async () => {
    await startBrowserMirror({ sessionId: 'same', deviceId: 'one', host: '127.0.0.1', port: 0, frameIntervalMs: 1_000 });
    const duplicate = await startBrowserMirror({ sessionId: 'same', deviceId: 'two', host: '127.0.0.1', port: 0, frameIntervalMs: 1_000 });
    expect(duplicate.ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run the failing mirror tests**

Run:

```bash
npm --prefix mcp-server test -- browserMirror.test.ts
```

Expected: failure because `mcp-server/src/mirror/browserMirror.ts` does not exist.

- [ ] **Step 3: Add mirror session implementation**

Create `mcp-server/src/mirror/browserMirror.ts`:

```typescript
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { URL } from 'node:url';
import { adb, resolveAdbExecutable } from '../android/adb.js';
import { mapBrowserPointToDevice, parseWmSize, type BrowserPoint } from '../android/display.js';
import { captureScreencapPng } from '../android/screencap.js';
import { fail, ok, type Failure } from '../shared/result.js';

export interface StartBrowserMirrorInput {
  sessionId: string;
  deviceId: string;
  host?: string;
  port?: number;
  frameIntervalMs?: number;
}

export interface BrowserMirrorSessionInfo {
  sessionId: string;
  deviceId: string;
  host: string;
  port: number;
  url: string;
  frameIntervalMs: number;
  startedAt: string;
}

interface BrowserMirrorSession extends BrowserMirrorSessionInfo {
  server: Server;
}

const sessions = new Map<string, BrowserMirrorSession>();

export function buildMirrorHtml(input: { sessionId: string; frameIntervalMs: number }): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Android Mirror ${input.sessionId}</title>
  <style>
    html, body { margin: 0; height: 100%; background: #111; color: #eee; font-family: system-ui, sans-serif; }
    main { display: grid; grid-template-rows: auto 1fr; height: 100%; }
    header { padding: 8px 12px; background: #1f1f1f; font-size: 13px; }
    img { display: block; max-width: 100vw; max-height: calc(100vh - 38px); margin: auto; object-fit: contain; cursor: crosshair; }
  </style>
</head>
<body>
  <main>
    <header>Android mirror: ${input.sessionId}</header>
    <img id="screen" alt="Android device screen">
  </main>
  <script>
    const img = document.getElementById('screen');
    function refresh() {
      img.src = '/frame.png?ts=' + Date.now();
    }
    img.addEventListener('click', async (event) => {
      const rect = img.getBoundingClientRect();
      await fetch('/tap', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          clientX: event.clientX,
          clientY: event.clientY,
          elementLeft: rect.left,
          elementTop: rect.top,
          elementWidth: rect.width,
          elementHeight: rect.height
        })
      });
      refresh();
    });
    refresh();
    setInterval(refresh, ${input.frameIntervalMs});
  </script>
</body>
</html>`;
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload, null, 2));
}

async function readRequestJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function getDeviceDisplaySize(deviceId: string): Promise<{ width: number; height: number }> {
  const result = await adb(['-s', deviceId, 'shell', 'wm', 'size'], { timeoutMs: 15_000 });
  if (!result.ok) {
    throw new Error(result.stderrTail || result.stdoutTail || 'Unable to read device display size.');
  }
  return parseWmSize(result.stdout);
}

async function handleTapRequest(deviceId: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const body = (await readRequestJson(request)) as Omit<BrowserPoint, 'deviceWidth' | 'deviceHeight'>;
  const display = await getDeviceDisplaySize(deviceId);
  const point = mapBrowserPointToDevice({ ...body, deviceWidth: display.width, deviceHeight: display.height });
  const tap = await adb(['-s', deviceId, 'shell', 'input', 'tap', String(point.x), String(point.y)], { timeoutMs: 15_000 });
  sendJson(response, tap.ok ? 200 : 500, tap.ok ? ok({ point }) : tap);
}

async function routeRequest(session: BrowserMirrorSession, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', session.url);

  if (request.method === 'GET' && url.pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(buildMirrorHtml({ sessionId: session.sessionId, frameIntervalMs: session.frameIntervalMs }));
    return;
  }

  if (request.method === 'GET' && url.pathname === '/frame.png') {
    const frame = await captureScreencapPng(resolveAdbExecutable(), session.deviceId);
    if (!frame.ok) {
      sendJson(response, 500, frame);
      return;
    }
    response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    response.end(frame.bytes);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/tap') {
    await handleTapRequest(session.deviceId, request, response);
    return;
  }

  sendJson(response, 404, fail('COMMAND_FAILED', 'browser mirror', null, '', `Unknown mirror route: ${url.pathname}`));
}

export type StartBrowserMirrorResult = (BrowserMirrorSessionInfo & { ok: true }) | Failure;

export async function startBrowserMirror(input: StartBrowserMirrorInput): Promise<StartBrowserMirrorResult> {
  if (sessions.has(input.sessionId)) {
    return fail('COMMAND_FAILED', 'start browser mirror', null, '', `Mirror session ${input.sessionId} already exists.`, [
      'Stop the existing browser mirror session before reusing the same sessionId.'
    ]);
  }

  const host = input.host ?? '127.0.0.1';
  const requestedPort = input.port ?? 0;
  const frameIntervalMs = Math.min(Math.max(input.frameIntervalMs ?? 750, 250), 5_000);

  return await new Promise<StartBrowserMirrorResult>((resolve) => {
    const server = createServer((request, response) => {
      const session = sessions.get(input.sessionId);
      if (!session) {
        sendJson(response, 410, fail('COMMAND_FAILED', 'browser mirror', null, '', 'Mirror session is closed.'));
        return;
      }
      routeRequest(session, request, response).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        sendJson(response, 500, fail('COMMAND_FAILED', 'browser mirror', null, '', message));
      });
    });

    server.once('error', (error) => {
      resolve(fail('COMMAND_FAILED', 'start browser mirror', null, '', error.message));
    });

    server.listen(requestedPort, host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : requestedPort;
      const url = `http://${host}:${port}/`;
      const session: BrowserMirrorSession = {
        sessionId: input.sessionId,
        deviceId: input.deviceId,
        host,
        port,
        url,
        frameIntervalMs,
        startedAt: new Date().toISOString(),
        server
      };
      sessions.set(input.sessionId, session);
      resolve(
        ok({
          sessionId: session.sessionId,
          deviceId: session.deviceId,
          host: session.host,
          port: session.port,
          url: session.url,
          frameIntervalMs: session.frameIntervalMs,
          startedAt: session.startedAt
        })
      );
    });
  });
}

export function getBrowserMirrorStatus(sessionId: string): { ok: true; session: BrowserMirrorSessionInfo } | Failure {
  const session = sessions.get(sessionId);
  if (!session) {
    return fail('COMMAND_FAILED', 'get browser mirror status', null, '', `Mirror session ${sessionId} does not exist.`);
  }

  const { server: _server, ...info } = session;
  return ok({ session: info });
}

export async function stopBrowserMirror(sessionId: string): Promise<{ ok: true; sessionId: string; stopped: true } | Failure> {
  const session = sessions.get(sessionId);
  if (!session) {
    return fail('COMMAND_FAILED', 'stop browser mirror', null, '', `Mirror session ${sessionId} does not exist.`);
  }

  sessions.delete(sessionId);
  await new Promise<void>((resolve) => session.server.close(() => resolve()));
  return ok({ sessionId, stopped: true });
}

export async function resetBrowserMirrorSessionsForTests(): Promise<void> {
  await Promise.all([...sessions.keys()].map((sessionId) => stopBrowserMirror(sessionId)));
}
```

- [ ] **Step 4: Run mirror tests**

Run:

```bash
npm --prefix mcp-server test -- browserMirror.test.ts
```

Expected: `browserMirror.test.ts` passes.

- [ ] **Step 5: Commit mirror sessions**

Run:

```bash
git add mcp-server/src/mirror/browserMirror.ts mcp-server/test/browserMirror.test.ts
git commit -m "feat: add browser mirror sessions"
```

---

### Task 6: Register Browser Mirror MCP Tools

**Files:**
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

- [ ] **Step 1: Add handler tests through smoke coverage**

Extend `mcp-server/test/smoke.test.ts` with a test that verifies the server still creates after registering Phase 2 tools:

```typescript
import { describe, expect, it } from 'vitest';
import { createServer } from '../src/index.js';

describe('MCP server bootstrap', () => {
  it('creates the androidbuildmcp server', () => {
    const server = createServer();
    expect(server).toBeDefined();
  });
});
```

If this file already has the same assertion, keep one copy only.

- [ ] **Step 2: Add browser mirror handlers**

Append these imports to `mcp-server/src/tools/handlers.ts`:

```typescript
import {
  getBrowserMirrorStatus,
  startBrowserMirror,
  stopBrowserMirror
} from '../mirror/browserMirror.js';
```

Append these handler functions to `mcp-server/src/tools/handlers.ts`:

```typescript
export async function handleStartBrowserMirror(input: {
  sessionId: string;
  deviceId: string;
  host?: string;
  port?: number;
  frameIntervalMs?: number;
}): Promise<JsonTextContent> {
  return jsonText(await startBrowserMirror(input));
}

export async function handleGetBrowserMirrorStatus(input: { sessionId: string }): Promise<JsonTextContent> {
  return jsonText(getBrowserMirrorStatus(input.sessionId));
}

export async function handleStopBrowserMirror(input: { sessionId: string }): Promise<JsonTextContent> {
  return jsonText(await stopBrowserMirror(input.sessionId));
}
```

- [ ] **Step 3: Register the MCP tools**

Add these imports in `mcp-server/src/index.ts`:

```typescript
  handleGetBrowserMirrorStatus,
  handleStartBrowserMirror,
  handleStopBrowserMirror,
```

Register the tools after `stop_logcat` and before `capture_logcat`:

```typescript
  server.registerTool(
    'start_browser_mirror',
    {
      description: 'Start a managed browser-visible Android mirror backed by adb screencap frames.',
      inputSchema: {
        sessionId: z.string(),
        deviceId: z.string(),
        host: z.string().optional(),
        port: z.number().int().nonnegative().optional(),
        frameIntervalMs: z.number().int().positive().optional()
      }
    },
    handleStartBrowserMirror
  );

  server.registerTool(
    'get_browser_mirror_status',
    {
      description: 'Return status for a managed browser mirror session.',
      inputSchema: { sessionId: z.string() }
    },
    handleGetBrowserMirrorStatus
  );

  server.registerTool(
    'stop_browser_mirror',
    {
      description: 'Stop a managed browser mirror session.',
      inputSchema: { sessionId: z.string() }
    },
    handleStopBrowserMirror
  );
```

- [ ] **Step 4: Run tests and build**

Run:

```bash
npm --prefix mcp-server test
npm --prefix mcp-server run build
```

Expected:

```text
All Vitest suites pass.
TypeScript build exits 0.
```

- [ ] **Step 5: Commit MCP tool registration**

Run:

```bash
git add mcp-server/src/tools/handlers.ts mcp-server/src/index.ts mcp-server/test/smoke.test.ts
git commit -m "feat: register browser mirror tools"
```

---

### Task 7: Expand Emulator Browser Skill

**Files:**
- Modify: `skills/android-emulator-browser/SKILL.md`

- [ ] **Step 1: Replace the emulator browser skill**

Replace `skills/android-emulator-browser/SKILL.md` with:

```markdown
---
name: android-emulator-browser
description: Mirror Android emulator or device UI into a browser-visible workflow with managed androidbuildmcp browser mirror sessions.
---

# Android Emulator Browser

Use this skill when the user wants to see or interact with an Android emulator or physical device through a browser-visible workflow.

## Default Workflow

1. Use `android-debugger-agent` to confirm the Android project builds and the target app launches.
2. Call `list_devices`.
3. If more than one device is connected, ask the user for the intended `deviceId`.
4. Call `start_browser_mirror` with an explicit `sessionId`, `deviceId`, and optional `frameIntervalMs`.
5. Open or provide the returned local `url`.
6. Use the browser mirror for visual inspection and click forwarding.
7. Use `screenshot` and `dump_ui_hierarchy` when a durable artifact or UIAutomator evidence is needed.
8. Call `stop_browser_mirror` when the visual debugging session is finished.

## Safety Rules

- Do not start an untracked mirror process.
- Use one explicit `sessionId` per mirror.
- Do not silently choose a device when multiple devices are connected.
- Stop mirror sessions before ending the task or switching devices.
- Prefer UIAutomator `tap_element` for repeatable automation; use mirror clicks for exploratory visual debugging.

## Mirror Characteristics

The Phase 2 mirror serves ADB screencap frames through a local HTTP server. This favors portability and browser visibility over high frame rate video. It is suitable for inspection, simple interaction, and screenshot-based QA. It is not a replacement for high-FPS game or animation profiling.

## Troubleshooting

- If the browser page is blank, call `get_browser_mirror_status`, then capture `screenshot`.
- If clicks land in the wrong place, check device rotation and display size with `get_device_info`.
- If frames update slowly, increase `frameIntervalMs` only after confirming ADB is responsive.
- If a Compose element is visible but cannot be found by `find_ui_element`, inspect Compose semantics and accessibility exposure.
```

- [ ] **Step 2: Validate plugin metadata**

Run:

```bash
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Expected:

```text
Plugin validation passed
```

- [ ] **Step 3: Commit browser skill expansion**

Run:

```bash
git add skills/android-emulator-browser/SKILL.md
git commit -m "docs: expand emulator browser skill"
```

---

### Task 8: Update Phase 2 Docs And Handoff

**Files:**
- Modify: `README.md`
- Modify: `docs/handoff/2026-07-09-host-handoff.md`
- Modify: `docs/superpowers/specs/2026-07-07-build-android-apps-design.md`
- Modify: `docs/superpowers/specs/2026-07-07-build-android-apps-rationale.md`

- [ ] **Step 1: Update README**

Append this section to `README.md` after Phase 1 verification:

````markdown

## Phase 2 Verification

Run static verification:

```bash
npm --prefix mcp-server test
npm --prefix mcp-server run build
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Run a live browser mirror smoke test when Android SDK and a device or emulator are available:

1. Confirm `adb devices -l` lists the target device.
2. Launch a debuggable Android app.
3. Start `start_browser_mirror` with a unique `sessionId`.
4. Open the returned local URL.
5. Confirm the browser shows the Android screen.
6. Click one visible safe UI target in the browser.
7. Capture `screenshot` and `dump_ui_hierarchy` for durable evidence.
8. Stop the session with `stop_browser_mirror`.
````

- [ ] **Step 2: Update the handoff guide**

Append this to `docs/handoff/2026-07-09-host-handoff.md`:

````markdown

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
````

- [ ] **Step 3: Update the AI design document**

In `docs/superpowers/specs/2026-07-07-build-android-apps-design.md`, replace the Phase 2 required capabilities list with:

```markdown
Required capabilities:

- Provide Compose state, Navigation, effects, previews, theming, list, form, and accessibility guidance.
- Include Compose semantics guidance for UI automation and accessibility.
- Implement a managed browser-visible mirror using ADB screencap frames served by the MCP server.
- Keep the mirror provider boundary small enough to replace the frame source with `scrcpy`, WebRTC, or another provider in a later phase.
- Add screenshot-based QA workflows.
```

Append this decision log entry:

```markdown
- 2026-07-09: Chose ADB screencap over `scrcpy` as the first browser mirror provider because it is browser-native, dependency-light, and easier to manage as an MCP-owned session. The tool contract stays provider-neutral for a future higher-FPS implementation.
```

- [ ] **Step 4: Update the rationale document**

Append this section before the decision log in `docs/superpowers/specs/2026-07-07-build-android-apps-rationale.md`:

```markdown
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
```

- [ ] **Step 5: Run docs validation and commit**

Run:

```bash
git diff --check
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
```

Expected:

```text
git diff --check prints nothing.
Plugin validation passed.
```

Commit:

```bash
git add README.md docs/handoff/2026-07-09-host-handoff.md docs/superpowers/specs/2026-07-07-build-android-apps-design.md docs/superpowers/specs/2026-07-07-build-android-apps-rationale.md
git commit -m "docs: document phase 2 mirror strategy"
```

---

### Task 9: Live Phase 2 Smoke Test

**Files:**
- Modify: `docs/handoff/2026-07-09-host-handoff.md`

- [ ] **Step 1: Confirm device availability**

Run:

```bash
adb devices -l
```

Expected: one emulator or physical device appears with state `device`.

- [ ] **Step 2: Build a sample app**

From a small Native Android Compose project outside the plugin repo, run:

```bash
./gradlew assembleDebug
```

Expected: Gradle exits 0 and produces a debug APK.

- [ ] **Step 3: Exercise Phase 1 app launch flow**

Use Build Android Apps MCP tools:

```text
detect_project
list_devices
assemble_debug
find_apk
install_apk
launch_app
```

Expected: the app launches on the selected device.

- [ ] **Step 4: Exercise browser mirror flow**

Use Build Android Apps MCP tools:

```text
start_browser_mirror
get_browser_mirror_status
stop_browser_mirror
```

Expected:

```text
start_browser_mirror returns a local URL such as http://127.0.0.1:49527/.
The URL displays Android frames in a browser.
get_browser_mirror_status returns the same session id and device id.
stop_browser_mirror closes the session.
```

- [ ] **Step 5: Record smoke test evidence**

Append a dated note to `docs/handoff/2026-07-09-host-handoff.md`:

```markdown

## Phase 2 Live Smoke Notes

- Date: 2026-07-09
- Host: macOS
- Device: emulator-5554 Pixel_7_API_35
- Sample app: ~/android-labs/compose-smoke-app
- Browser mirror URL returned: yes
- Browser frame visible: yes
- Click forwarding verified: yes
- Screenshot artifact: ~/android-labs/artifacts/phase2-smoke/screen.png
- UI hierarchy artifact: ~/android-labs/artifacts/phase2-smoke/hierarchy.xml
- Notes: Browser mirror showed the launched Compose screen and a safe button click reached the device.
```

Use the same field names and replace the example values with the actual smoke test data before committing.

- [ ] **Step 6: Commit smoke notes**

Run:

```bash
git add docs/handoff/2026-07-09-host-handoff.md
git commit -m "docs: record phase 2 smoke test"
```

---

## Final Verification

Run before reporting Phase 2 implementation complete:

```bash
npm --prefix mcp-server test
npm --prefix mcp-server run build
python ~/.codex/skills/.system/plugin-creator/scripts/validate_plugin.py "$PWD"
git log --oneline --decorate -8
git status --short
```

Expected:

- All Vitest tests pass.
- TypeScript build exits 0.
- Plugin validation passes.
- Recent commits show the Phase 2 task commits.
- Working tree is clean.

Live Android verification requires Android SDK platform-tools and a connected emulator or physical device. If no device is available, report that the live browser mirror smoke test was not run and include the static verification output.

## Spec Coverage Self-Review

- Compose state, Navigation, effects, previews, theming, list, form, and accessibility guidance: Task 2.
- Compose semantics guidance for UI automation and accessibility: Task 2.
- Browser-visible mirroring strategy: Tasks 3, 4, 5, and 6.
- Managed mirror lifecycle with explicit start/status/stop tools: Tasks 5 and 6.
- Screenshot-based QA workflow: Tasks 7 and 8.
- Mac handoff and Phase 2 readiness: Task 8.
- Live smoke evidence: Task 9.

No task implements Perfetto, Macrobenchmark, LeakCanary heap analysis, release signing automation, React Native, Flutter, Kotlin Multiplatform, or npm package publishing because those are outside Phase 2.
