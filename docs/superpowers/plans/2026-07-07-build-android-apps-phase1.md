# Build Android Apps Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Phase 1 of the `build-android-apps` Codex plugin: plugin metadata, Phase 1 skills, and a Node/TypeScript MCP server that can detect Android projects, run Gradle/ADB workflows, capture logs, inspect UI hierarchy, and expose those actions as MCP tools.

**Architecture:** The plugin root owns metadata, skills, docs, and a plugin-local MCP config. The `mcp-server/` package owns all executable logic, with focused modules for process execution, project detection, ADB/device parsing, APK/log handling, UI hierarchy parsing, and MCP tool registration. Skills stay procedural and call the MCP tools instead of embedding shell details.

**Tech Stack:** Codex plugin manifest, MCP TypeScript SDK `@modelcontextprotocol/sdk@^1.29.0`, Node.js 20+, TypeScript, Vitest, Zod, `fast-xml-parser`, Gradle wrapper/system Gradle, Android SDK platform-tools/ADB.

---

## Scope

This plan implements Phase 1 Debugger Core only. It creates scaffold files for future skills so plugin validation passes and the plugin shape is visible, but it only fully specifies `android-debugger-agent` and the Phase 1 MCP server.

## File Structure

Create or modify these files:

- Create: `.gitattributes`  
  Locks line endings for repo stability.
- Create: `.gitignore`  
  Excludes Node build artifacts, dependencies, logs, and Android generated artifacts.
- Create: `.codex-plugin/plugin.json`  
  Codex plugin manifest.
- Create: `.mcp.json`  
  Plugin-local MCP server config.
- Create: `README.md`  
  Human quickstart and validation commands.
- Create: `assets/build-android-apps-small.svg`  
  Composer icon used by the manifest.
- Create: `skills/android-debugger-agent/SKILL.md`  
  Phase 1 primary workflow skill.
- Create: `skills/android-compose-ui-patterns/SKILL.md`  
  Phase 2 scaffold skill with clear boundary.
- Create: `skills/android-performance-audit/SKILL.md`  
  Phase 3 scaffold skill with clear boundary.
- Create: `skills/android-memory-leaks/SKILL.md`  
  Phase 3 scaffold skill with clear boundary.
- Create: `skills/android-release-build/SKILL.md`  
  Phase 4 scaffold skill with clear boundary.
- Create: `skills/android-emulator-browser/SKILL.md`  
  Phase 2 scaffold skill with clear boundary.
- Create: `mcp-server/package.json`  
  MCP server package scripts and dependencies.
- Create: `mcp-server/tsconfig.json`  
  TypeScript build config.
- Create: `mcp-server/vitest.config.ts`  
  Test config.
- Create: `mcp-server/src/shared/result.ts`  
  Typed success/failure results, output truncation, secret masking.
- Create: `mcp-server/src/shared/command.ts`  
  Cross-platform `spawn` wrapper with timeout and output limits.
- Create: `mcp-server/src/project/gradle.ts`  
  Gradle root/module/applicationId/APK detection helpers.
- Create: `mcp-server/src/android/adb.ts`  
  ADB executable resolution, device parsing, and command helpers.
- Create: `mcp-server/src/android/logcat.ts`  
  logcat capture and crash summary helpers.
- Create: `mcp-server/src/android/ui.ts`  
  UIAutomator XML parsing, element matching, bounds helpers.
- Create: `mcp-server/src/tools/handlers.ts`  
  MCP tool handler functions.
- Create: `mcp-server/src/index.ts`  
  MCP server bootstrap and tool registration.
- Create: `mcp-server/test/result.test.ts`
- Create: `mcp-server/test/command.test.ts`
- Create: `mcp-server/test/gradle.test.ts`
- Create: `mcp-server/test/adb.test.ts`
- Create: `mcp-server/test/logcat.test.ts`
- Create: `mcp-server/test/ui.test.ts`
- Create: `docs/superpowers/plans/2026-07-07-build-android-apps-phase1.md`  
  This plan.

---

### Task 1: Plugin Scaffold And Repo Hygiene

**Files:**
- Create: `.gitattributes`
- Create: `.gitignore`
- Create: `.codex-plugin/plugin.json`
- Create: `.mcp.json`
- Create: `README.md`
- Create: `assets/build-android-apps-small.svg`
- Modify: `C:\Users\Jaewon\.agents\plugins\marketplace.json`

- [ ] **Step 1: Confirm the active plugin root**

Run:

```powershell
git rev-parse --show-toplevel
git branch --show-current
```

Expected while implementing this plan from the isolated worktree:

```text
C:/Users/Jaewon/plugins/build-android-apps/.worktrees/phase1-debugger-core
phase1-debugger-core
```

Do not run `create_basic_plugin.py` inside the worktree. That helper creates `<parent>\build-android-apps`, but this worktree is already the plugin root. Create the files below directly in this repository. Update the personal marketplace outside this repo only after plugin validation succeeds.

- [ ] **Step 2: Replace repo hygiene files**

Create `.gitattributes`:

```gitattributes
* text=auto eol=lf
*.bat text eol=crlf
*.cmd text eol=crlf
```

Create `.gitignore`:

```gitignore
node_modules/
dist/
coverage/
.turbo/
.serena/
.DS_Store
npm-debug.log*
yarn-debug.log*
yarn-error.log*
pnpm-debug.log*
*.log
*.hprof
*.trace
*.apk
*.aab
```

- [ ] **Step 3: Replace plugin manifest**

Replace `.codex-plugin/plugin.json` with:

```json
{
  "name": "build-android-apps",
  "version": "0.1.0",
  "description": "Build, run, inspect, and debug Native Android apps with Gradle, ADB, logcat, UIAutomator, and Jetpack Compose workflows.",
  "author": {
    "name": "Jaewon Heo"
  },
  "license": "MIT",
  "keywords": [
    "android",
    "gradle",
    "adb",
    "emulator",
    "logcat",
    "jetpack-compose",
    "debugging",
    "mcp"
  ],
  "skills": "./skills/",
  "mcpServers": "./.mcp.json",
  "interface": {
    "displayName": "Build Android Apps",
    "shortDescription": "Build, run, inspect, and debug Native Android apps with Gradle and ADB workflows",
    "longDescription": "Use Build Android Apps to detect Android Gradle projects, build debug APKs, install and launch apps on connected devices, capture logcat output, inspect screenshots and UIAutomator hierarchy, and interact with Android UI through safe MCP-backed workflows.",
    "developerName": "Jaewon Heo",
    "category": "Developer Tools",
    "capabilities": [
      "Interactive",
      "Read",
      "Write"
    ],
    "defaultPrompt": [
      "Build or debug a Native Android app with Gradle, ADB, logcat, and UIAutomator."
    ],
    "brandColor": "#3DDC84",
    "composerIcon": "./assets/build-android-apps-small.svg",
    "screenshots": []
  }
}
```

- [ ] **Step 4: Replace MCP config**

Replace `.mcp.json` with:

```json
{
  "mcpServers": {
    "androidbuildmcp": {
      "command": "node",
      "args": [
        "./mcp-server/dist/index.js"
      ]
    }
  }
}
```

- [ ] **Step 5: Add README and icon**

Create `README.md`:

```markdown
# Build Android Apps Plugin

Build Android Apps is a personal Codex plugin for Native Android development.

Phase 1 focuses on debugger workflows:

- detect Android Gradle projects
- run Gradle tasks
- build debug APKs
- list Android devices
- install and launch apps
- capture logcat
- capture screenshots
- inspect UIAutomator hierarchy
- tap, type, swipe, and press key events through ADB

## Development

Install and build the MCP server:

```powershell
npm --prefix mcp-server install
npm --prefix mcp-server run build
npm --prefix mcp-server test
```

Validate the plugin:

```powershell
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps
```

Phase 1 requires Android SDK platform-tools for live device workflows.
```

Create `assets/build-android-apps-small.svg`:

```svg
<svg width="64" height="64" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect width="64" height="64" rx="14" fill="#0B1411"/>
  <path d="M21 26C21 20.477 25.477 16 31 16H33C38.523 16 43 20.477 43 26V43C43 45.761 40.761 48 38 48H26C23.239 48 21 45.761 21 43V26Z" fill="#3DDC84"/>
  <path d="M25 16L20 9" stroke="#3DDC84" stroke-width="4" stroke-linecap="round"/>
  <path d="M39 16L44 9" stroke="#3DDC84" stroke-width="4" stroke-linecap="round"/>
  <circle cx="28" cy="27" r="2.5" fill="#0B1411"/>
  <circle cx="36" cy="27" r="2.5" fill="#0B1411"/>
  <path d="M28 38H36" stroke="#0B1411" stroke-width="4" stroke-linecap="round"/>
</svg>
```

- [ ] **Step 6: Validate and commit scaffold**

Run:

```powershell
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps\.worktrees\phase1-debugger-core
```

Expected: validation fails only if skills are missing `SKILL.md`. That failure is acceptable at this point because Task 2 creates skills.

Commit:

```powershell
git add .gitattributes .gitignore .codex-plugin/plugin.json .mcp.json README.md assets/build-android-apps-small.svg
git commit -m "chore: scaffold android plugin metadata"
```

Record the marketplace change in the final implementation summary because `C:\Users\Jaewon\.agents\plugins\marketplace.json` lives outside this plugin repo.

---

### Task 2: Phase 1 Skill Documents

**Files:**
- Create: `skills/android-debugger-agent/SKILL.md`
- Create: `skills/android-compose-ui-patterns/SKILL.md`
- Create: `skills/android-performance-audit/SKILL.md`
- Create: `skills/android-memory-leaks/SKILL.md`
- Create: `skills/android-release-build/SKILL.md`
- Create: `skills/android-emulator-browser/SKILL.md`

- [ ] **Step 1: Create the primary debugger skill**

Create `skills/android-debugger-agent/SKILL.md`:

```markdown
---
name: android-debugger-agent
description: Build, install, launch, inspect, and debug Native Android apps with the androidbuildmcp Gradle, ADB, logcat, screenshot, and UIAutomator tools.
---

# Android Debugger Agent

## Overview

Use `androidbuildmcp` for Native Android debugger workflows. Prefer MCP tools over ad hoc shell commands when building, installing, launching, collecting logs, taking screenshots, dumping UI hierarchy, or interacting with Android UI.

## Default Workflow

Follow this sequence unless the user asks for a narrower action.

1. Call `detect_project` with the current workspace path.
2. Call `list_devices`.
3. If multiple devices are connected, ask the user for a `deviceId`.
4. Call `assemble_debug` unless the user requested a different Gradle task.
5. Call `find_apk`.
6. Call `install_apk`.
7. Call `launch_app`.
8. Call `capture_logcat` for a bounded log window.
9. Call `screenshot`.
10. Call `dump_ui_hierarchy`.
11. Use `find_ui_element` and `tap_element` for UI interaction.
12. Summarize build output, logcat findings, screenshot path, hierarchy path, and next action.

## Safety Rules

- Do not choose a device silently when more than one device is connected.
- Do not call `clear_app_data` or `uninstall_app` unless the user explicitly asks or approves that destructive action.
- Prefer `tap_element` over raw coordinate `tap`.
- If `find_ui_element` fails, capture a fresh screenshot and hierarchy before concluding the element is unavailable.
- Treat missing Compose nodes as a possible semantics or accessibility exposure issue.

## Failure Handling

When an MCP tool returns `ok: false`:

1. Read `classification`.
2. Inspect `stdoutTail`, `stderrTail`, and artifact paths.
3. Present one to three grounded hypotheses.
4. Ask before destructive remediation.
5. Re-run the same failing command after changes.

## Compose Automation Note

The plugin supports Compose apps through Android Accessibility and UIAutomator hierarchy when operating outside the app process. `uiautomator dump` emits XML, but XML is only the external hierarchy format. Encourage stable visible text, `contentDescription`, accessibility semantics, and `Modifier.testTag` with `testTagsAsResourceId = true` when external UI automation needs stable handles.
```

- [ ] **Step 2: Create scaffold skills with clear boundaries**

Create `skills/android-compose-ui-patterns/SKILL.md`:

```markdown
---
name: android-compose-ui-patterns
description: Build and refactor Jetpack Compose UI with state, navigation, effects, theming, accessibility, and automation-friendly semantics guidance.
---

# Android Compose UI Patterns

This skill is a Phase 2 expansion point. In Phase 1, use it only for design guidance and code review notes. For running apps, collecting logs, screenshots, or interacting with devices, use `android-debugger-agent`.

## Guidance

- Read nearby Compose code before proposing patterns.
- Prefer explicit state ownership and small composables.
- Keep side effects in lifecycle-aware APIs such as `LaunchedEffect`, `DisposableEffect`, and ViewModel scopes.
- Prefer accessible text, `contentDescription`, and semantics that also improve UI automation.
- Use `Modifier.testTag` for stable test handles when the project already follows that convention.
```

Create `skills/android-performance-audit/SKILL.md`:

```markdown
---
name: android-performance-audit
description: Audit Native Android startup, rendering, scrolling, and Compose performance with measurement-first workflows.
---

# Android Performance Audit

This skill is a Phase 3 expansion point. In Phase 1, use it for lightweight code review guidance only. Do not claim Perfetto, Macrobenchmark, or Baseline Profile evidence unless those tools were actually run.

## Guidance

- Start from a concrete user-visible slowdown.
- Separate startup, rendering, scrolling, I/O, and recomposition concerns.
- Prefer before-and-after measurements.
- Keep performance fixes scoped to the measured problem.
```

Create `skills/android-memory-leaks/SKILL.md`:

```markdown
---
name: android-memory-leaks
description: Investigate Native Android memory growth, retained objects, lifecycle leaks, and LeakCanary findings.
---

# Android Memory Leaks

This skill is a Phase 3 expansion point. In Phase 1, use it for reasoning about leak risks and log evidence. Do not claim heap dump or LeakCanary proof unless those artifacts were produced.

## Guidance

- Identify the retained owner and expected lifecycle.
- Check Activity, Fragment, ViewModel, coroutine, listener, callback, and Context capture patterns.
- Preserve reproduction steps and evidence paths.
```

Create `skills/android-release-build/SKILL.md`:

```markdown
---
name: android-release-build
description: Prepare Native Android release APK and AAB builds with signing, versioning, R8, mapping, and bundle validation guidance.
---

# Android Release Build

This skill is a Phase 4 expansion point. In Phase 1, use it for high-level review only. Do not modify signing credentials or release secrets.

## Guidance

- Keep signing material out of source control.
- Verify versionCode, versionName, minSdk, targetSdk, and release artifact paths.
- Preserve mapping files when R8 or ProGuard is enabled.
```

Create `skills/android-emulator-browser/SKILL.md`:

```markdown
---
name: android-emulator-browser
description: Mirror Android emulator UI into a browser-visible workflow after the mirroring strategy is implemented.
---

# Android Emulator Browser

This skill is a Phase 2 expansion point. In Phase 1, use `android-debugger-agent` screenshots and UIAutomator hierarchy instead of browser mirroring.

## Guidance

- Do not start untracked long-running mirror processes.
- Prefer screenshot and hierarchy artifacts until a managed mirror process exists.
```

- [ ] **Step 3: Validate and commit skills**

Run:

```powershell
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps\.worktrees\phase1-debugger-core
```

Expected:

```text
Plugin validation passed: C:\Users\Jaewon\plugins\build-android-apps
```

Commit:

```powershell
git add skills .codex-plugin/plugin.json .mcp.json
git commit -m "docs: add android plugin skills"
```

---

### Task 3: MCP Package And Test Harness

**Files:**
- Create: `mcp-server/package.json`
- Create: `mcp-server/tsconfig.json`
- Create: `mcp-server/vitest.config.ts`
- Create: `mcp-server/src/index.ts`
- Create: `mcp-server/test/smoke.test.ts`

- [ ] **Step 1: Write a failing smoke test**

Create `mcp-server/test/smoke.test.ts`:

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

- [ ] **Step 2: Add package files and run the failing test**

Create `mcp-server/package.json`:

```json
{
  "name": "androidbuildmcp",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "bin": {
    "androidbuildmcp": "./dist/index.js"
  },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "dev:mcp": "tsx src/index.ts",
    "mcp": "node dist/index.js"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.29.0",
    "fast-xml-parser": "^4.5.0",
    "zod": "^3.25.76"
  },
  "devDependencies": {
    "@types/node": "^20.14.12",
    "tsx": "^4.19.2",
    "typescript": "^5.5.4",
    "vitest": "^2.1.9"
  }
}
```

Create `mcp-server/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "outDir": "dist",
    "rootDir": "src",
    "types": [
      "node"
    ]
  },
  "include": [
    "src/**/*.ts"
  ]
}
```

Create `mcp-server/vitest.config.ts`:

```typescript
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts']
  }
});
```

Run:

```powershell
npm --prefix mcp-server install
npm --prefix mcp-server test -- smoke.test.ts
```

Expected: failure because `mcp-server/src/index.ts` does not exist.

- [ ] **Step 3: Add minimal MCP bootstrap**

Create `mcp-server/src/index.ts`:

```typescript
#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

export function createServer(): McpServer {
  return new McpServer({
    name: 'androidbuildmcp',
    version: '0.1.0'
  });
}

export async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
```

- [ ] **Step 4: Run tests and build**

Run:

```powershell
npm --prefix mcp-server test
npm --prefix mcp-server run build
```

Expected: both commands pass.

- [ ] **Step 5: Commit package harness**

```powershell
git add mcp-server/package.json mcp-server/package-lock.json mcp-server/tsconfig.json mcp-server/vitest.config.ts mcp-server/src/index.ts mcp-server/test/smoke.test.ts
git commit -m "feat: add android mcp server harness"
```

---

### Task 3.5: Personal Marketplace Registration

**Files:**
- Modify: `C:\Users\Jaewon\.agents\plugins\marketplace.json`

- [ ] **Step 1: Inspect current marketplace**

Run:

```powershell
if (Test-Path C:\Users\Jaewon\.agents\plugins\marketplace.json) { Get-Content -Raw C:\Users\Jaewon\.agents\plugins\marketplace.json } else { 'missing' }
```

Expected: either existing JSON or `missing`.

- [ ] **Step 2: Update marketplace using a targeted script**

Run this PowerShell command from any directory:

```powershell
$path = 'C:\Users\Jaewon\.agents\plugins\marketplace.json'
$dir = Split-Path -Parent $path
New-Item -ItemType Directory -Force $dir | Out-Null
if (Test-Path $path) {
  $json = Get-Content -Raw $path | ConvertFrom-Json
} else {
  $json = [pscustomobject]@{
    name = 'personal'
    interface = [pscustomobject]@{ displayName = 'Personal' }
    plugins = @()
  }
}
$entry = [pscustomobject]@{
  name = 'build-android-apps'
  source = [pscustomobject]@{
    source = 'local'
    path = './plugins/build-android-apps'
  }
  policy = [pscustomobject]@{
    installation = 'AVAILABLE'
    authentication = 'ON_INSTALL'
  }
  category = 'Developer Tools'
}
$plugins = @($json.plugins | Where-Object { $_.name -ne 'build-android-apps' })
$json.plugins = @($plugins + $entry)
$json | ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8 $path
```

Expected: `marketplace.json` contains one `build-android-apps` entry with `source.path` set to `./plugins/build-android-apps`.

- [ ] **Step 3: Record marketplace status**

Run:

```powershell
Select-String -Path C:\Users\Jaewon\.agents\plugins\marketplace.json -Pattern 'build-android-apps','./plugins/build-android-apps'
```

Expected: both strings are found. Do not commit this file from the plugin worktree because it lives outside the repo.

---

### Task 4: Shared Result And Command Runner

**Files:**
- Create: `mcp-server/src/shared/result.ts`
- Create: `mcp-server/src/shared/command.ts`
- Create: `mcp-server/test/result.test.ts`
- Create: `mcp-server/test/command.test.ts`

- [ ] **Step 1: Write failing result helper tests**

Create `mcp-server/test/result.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { fail, maskSecrets, ok, tail } from '../src/shared/result.js';

describe('result helpers', () => {
  it('builds success and failure payloads', () => {
    expect(ok({ value: 1 })).toEqual({ ok: true, value: 1 });
    expect(fail('NO_DEVICES', 'adb devices', 2, 'out', 'err')).toMatchObject({
      ok: false,
      classification: 'NO_DEVICES',
      command: 'adb devices',
      exitCode: 2
    });
  });

  it('tails long output', () => {
    expect(tail('abcdef', 3)).toBe('def');
  });

  it('masks common secrets', () => {
    const masked = maskSecrets('Authorization: Bearer abc\npassword=my-secret\ntoken: raw');
    expect(masked).toContain('Authorization: Bearer [REDACTED]');
    expect(masked).toContain('password=[REDACTED]');
    expect(masked).toContain('token: [REDACTED]');
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- result.test.ts
```

Expected: failure because `src/shared/result.ts` does not exist.

- [ ] **Step 2: Implement result helpers**

Create `mcp-server/src/shared/result.ts`:

```typescript
export type ErrorClassification =
  | 'GRADLE_NOT_FOUND'
  | 'ANDROID_SDK_NOT_FOUND'
  | 'NO_DEVICES'
  | 'MULTIPLE_DEVICES'
  | 'DEVICE_OFFLINE'
  | 'GRADLE_BUILD_FAILED'
  | 'APK_NOT_FOUND'
  | 'ADB_INSTALL_FAILED'
  | 'APP_LAUNCH_FAILED'
  | 'LOGCAT_CAPTURE_FAILED'
  | 'UI_HIERARCHY_UNAVAILABLE'
  | 'UI_ELEMENT_NOT_FOUND'
  | 'COMMAND_TIMEOUT'
  | 'COMMAND_FAILED';

export type Success<T extends object> = { ok: true } & T;

export interface Failure {
  ok: false;
  classification: ErrorClassification;
  command: string;
  exitCode: number | null;
  stdoutTail: string;
  stderrTail: string;
  nextActions: string[];
}

export function ok<T extends object>(payload: T): Success<T> {
  return { ok: true, ...payload };
}

export function tail(value: string, maxChars = 4000): string {
  if (value.length <= maxChars) return value;
  return value.slice(value.length - maxChars);
}

export function maskSecrets(value: string): string {
  return value
    .replace(/(Authorization:\s*Bearer\s+)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(password\s*[=:]\s*)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(token\s*[=:]\s*)[^\s]+/gi, '$1[REDACTED]');
}

export function fail(
  classification: ErrorClassification,
  command: string,
  exitCode: number | null,
  stdout: string,
  stderr: string,
  nextActions: string[] = []
): Failure {
  return {
    ok: false,
    classification,
    command,
    exitCode,
    stdoutTail: tail(maskSecrets(stdout)),
    stderrTail: tail(maskSecrets(stderr)),
    nextActions
  };
}
```

- [ ] **Step 3: Write failing command runner tests**

Create `mcp-server/test/command.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/shared/command.js';

describe('runCommand', () => {
  it('captures stdout from a successful process', async () => {
    const result = await runCommand(process.execPath, ['-e', 'console.log("hello")']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.stdout.trim()).toBe('hello');
      expect(result.exitCode).toBe(0);
    }
  });

  it('classifies timeout', async () => {
    const result = await runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 2000)'], {
      timeoutMs: 100
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.classification).toBe('COMMAND_TIMEOUT');
    }
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- command.test.ts
```

Expected: failure because `src/shared/command.ts` does not exist.

- [ ] **Step 4: Implement command runner**

Create `mcp-server/src/shared/command.ts`:

```typescript
import { spawn } from 'node:child_process';
import { fail, type ErrorClassification, type Failure, ok } from './result.js';

export interface CommandOptions {
  cwd?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  classificationOnFailure?: ErrorClassification;
  env?: NodeJS.ProcessEnv;
}

export interface CommandSuccess {
  ok: true;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CommandResult = CommandSuccess | Failure;

function appendBounded(current: string, chunk: Buffer, maxOutputBytes: number): string {
  const next = current + chunk.toString('utf8');
  if (Buffer.byteLength(next, 'utf8') <= maxOutputBytes) return next;
  return next.slice(next.length - maxOutputBytes);
}

export async function runCommand(
  file: string,
  args: string[],
  options: CommandOptions = {}
): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxOutputBytes = options.maxOutputBytes ?? 512_000;
  const command = [file, ...args].join(' ');

  return await new Promise<CommandResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn(file, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      shell: false,
      windowsHide: true
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      resolve(fail('COMMAND_TIMEOUT', command, null, stdout, stderr, [
        `Increase timeout if ${file} is expected to run longer than ${timeoutMs}ms.`,
        'Check whether the command is waiting for interactive input.'
      ]));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout = appendBounded(stdout, chunk, maxOutputBytes);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr = appendBounded(stderr, chunk, maxOutputBytes);
    });

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(fail(options.classificationOnFailure ?? 'COMMAND_FAILED', command, null, stdout, `${stderr}\n${String(error)}`));
    });

    child.on('close', (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (exitCode === 0) {
        resolve(ok({ command, exitCode: 0, stdout, stderr }));
      } else {
        resolve(fail(options.classificationOnFailure ?? 'COMMAND_FAILED', command, exitCode, stdout, stderr));
      }
    });
  });
}
```

- [ ] **Step 5: Run tests and commit**

Run:

```powershell
npm --prefix mcp-server test -- result.test.ts command.test.ts
npm --prefix mcp-server run build
```

Expected: both commands pass.

Commit:

```powershell
git add mcp-server/src/shared mcp-server/test/result.test.ts mcp-server/test/command.test.ts
git commit -m "feat: add mcp result and command helpers"
```

---

### Task 5: Gradle Project Detection

**Files:**
- Create: `mcp-server/src/project/gradle.ts`
- Create: `mcp-server/test/gradle.test.ts`

- [ ] **Step 1: Write failing Gradle tests**

Create `mcp-server/test/gradle.test.ts`:

```typescript
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { detectProject, findApks, parseSettingsModules } from '../src/project/gradle.js';

function fixture(): string {
  const root = join(tmpdir(), `androidbuildmcp-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  mkdirSync(join(root, 'app'), { recursive: true });
  mkdirSync(join(root, 'app', 'build', 'outputs', 'apk', 'debug'), { recursive: true });
  writeFileSync(join(root, 'settings.gradle.kts'), 'pluginManagement {}\ndependencyResolutionManagement {}\nrootProject.name = "Demo"\ninclude(":app")\n');
  writeFileSync(join(root, 'gradlew.bat'), '@echo off\n');
  writeFileSync(join(root, 'app', 'build.gradle.kts'), 'plugins { id("com.android.application") }\n\nandroid { namespace = "com.example.demo"\n    defaultConfig { applicationId = "com.example.demo" }\n}\n');
  writeFileSync(join(root, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), 'apk');
  return root;
}

describe('Gradle project helpers', () => {
  it('parses included modules', () => {
    expect(parseSettingsModules('include(":app", ":feature")\ninclude(":wear")')).toEqual(['app', 'feature', 'wear']);
  });

  it('detects root, wrapper, app module, and applicationId', () => {
    const root = fixture();
    const project = detectProject(root);
    expect(project.gradleRoot).toBe(root);
    expect(project.gradleExecutable.endsWith('gradlew.bat')).toBe(true);
    expect(project.appModules.map((module) => module.name)).toEqual(['app']);
    expect(project.appModules[0]?.applicationIds).toEqual(['com.example.demo']);
  });

  it('finds debug APKs', () => {
    const root = fixture();
    expect(findApks(root, 'app', 'debug')).toHaveLength(1);
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- gradle.test.ts
```

Expected: failure because `src/project/gradle.ts` does not exist.

- [ ] **Step 2: Implement Gradle helpers**

Create `mcp-server/src/project/gradle.ts`:

```typescript
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export interface AndroidModule {
  name: string;
  path: string;
  buildFile: string;
  applicationIds: string[];
}

export interface DetectedProject {
  gradleRoot: string;
  settingsFile: string | null;
  gradleExecutable: string;
  appModules: AndroidModule[];
}

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'];
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'];

export function findGradleRoot(startCwd: string): string {
  let current = resolve(startCwd);
  while (true) {
    if (SETTINGS_FILES.some((file) => existsSync(join(current, file))) || BUILD_FILES.some((file) => existsSync(join(current, file)))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return resolve(startCwd);
    current = parent;
  }
}

export function findSettingsFile(root: string): string | null {
  for (const file of SETTINGS_FILES) {
    const candidate = join(root, file);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function parseSettingsModules(contents: string): string[] {
  const modules = new Set<string>();
  const includeCallPattern = /include\s*\(([^)]*)\)|include\s+([^\n]+)/g;
  for (const match of contents.matchAll(includeCallPattern)) {
    const raw = match[1] ?? match[2] ?? '';
    for (const moduleMatch of raw.matchAll(/['"]:(.*?)['"]/g)) {
      modules.add(moduleMatch[1].replace(/:/g, '/'));
    }
  }
  return [...modules].sort();
}

export function gradleExecutable(root: string): string {
  const windowsWrapper = join(root, 'gradlew.bat');
  const unixWrapper = join(root, 'gradlew');
  if (process.platform === 'win32' && existsSync(windowsWrapper)) return windowsWrapper;
  if (existsSync(unixWrapper)) return unixWrapper;
  if (existsSync(windowsWrapper)) return windowsWrapper;
  return 'gradle';
}

function readIfExists(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : '';
}

function findBuildFile(modulePath: string): string | null {
  for (const file of BUILD_FILES) {
    const candidate = join(modulePath, file);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function inferApplicationIds(buildContents: string): string[] {
  const ids = new Set<string>();
  const patterns = [
    /applicationId\s*=\s*["']([^"']+)["']/g,
    /applicationId\s+["']([^"']+)["']/g
  ];
  for (const pattern of patterns) {
    for (const match of buildContents.matchAll(pattern)) {
      ids.add(match[1]);
    }
  }
  return [...ids].sort();
}

export function detectAndroidModules(root: string): AndroidModule[] {
  const settingsFile = findSettingsFile(root);
  const moduleNames = settingsFile ? parseSettingsModules(readFileSync(settingsFile, 'utf8')) : readdirSync(root).filter((name) => {
    const candidate = join(root, name);
    return statSync(candidate).isDirectory();
  });

  const modules: AndroidModule[] = [];
  for (const name of moduleNames) {
    const modulePath = join(root, name);
    const buildFile = findBuildFile(modulePath);
    if (!buildFile) continue;
    const contents = readIfExists(buildFile);
    if (!/com\.android\.application/.test(contents)) continue;
    modules.push({
      name,
      path: modulePath,
      buildFile,
      applicationIds: inferApplicationIds(contents)
    });
  }
  return modules.sort((a, b) => a.name.localeCompare(b.name));
}

export function detectProject(cwd: string): DetectedProject {
  const gradleRoot = findGradleRoot(cwd);
  return {
    gradleRoot,
    settingsFile: findSettingsFile(gradleRoot),
    gradleExecutable: gradleExecutable(gradleRoot),
    appModules: detectAndroidModules(gradleRoot)
  };
}

export function findApks(root: string, moduleName: string, variant = 'debug'): string[] {
  const outputDir = join(root, moduleName, 'build', 'outputs', 'apk', variant.toLowerCase());
  if (!existsSync(outputDir)) return [];
  return readdirSync(outputDir)
    .filter((name) => name.endsWith('.apk'))
    .map((name) => join(outputDir, name))
    .sort((a, b) => basename(a).localeCompare(basename(b)));
}
```

- [ ] **Step 3: Run tests and commit**

Run:

```powershell
npm --prefix mcp-server test -- gradle.test.ts
npm --prefix mcp-server run build
```

Expected: both commands pass.

Commit:

```powershell
git add mcp-server/src/project/gradle.ts mcp-server/test/gradle.test.ts
git commit -m "feat: detect android gradle projects"
```

---

### Task 6: ADB Device And Log Helpers

**Files:**
- Create: `mcp-server/src/android/adb.ts`
- Create: `mcp-server/src/android/logcat.ts`
- Create: `mcp-server/test/adb.test.ts`
- Create: `mcp-server/test/logcat.test.ts`

- [ ] **Step 1: Write failing ADB tests**

Create `mcp-server/test/adb.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { parseAdbDevices, resolveAdbExecutable } from '../src/android/adb.js';

describe('ADB helpers', () => {
  it('parses adb devices output', () => {
    const devices = parseAdbDevices('List of devices attached\nemulator-5554\tdevice product:sdk model:Pixel_7 device:emu transport_id:1\nABC123\toffline\n');
    expect(devices).toEqual([
      {
        id: 'emulator-5554',
        state: 'device',
        isEmulator: true,
        details: 'product:sdk model:Pixel_7 device:emu transport_id:1'
      },
      {
        id: 'ABC123',
        state: 'offline',
        isEmulator: false,
        details: ''
      }
    ]);
  });

  it('uses ANDROID_HOME platform-tools when present in env', () => {
    const executable = resolveAdbExecutable({ ANDROID_HOME: 'C:/Android/Sdk' }, 'win32');
    expect(executable.replace(/\\/g, '/')).toBe('C:/Android/Sdk/platform-tools/adb.exe');
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- adb.test.ts
```

Expected: failure because `src/android/adb.ts` does not exist.

- [ ] **Step 2: Implement ADB helpers**

Create `mcp-server/src/android/adb.ts`:

```typescript
import { join } from 'node:path';
import { runCommand, type CommandResult } from '../shared/command.js';

export interface AdbDevice {
  id: string;
  state: string;
  isEmulator: boolean;
  details: string;
}

export function resolveAdbExecutable(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string {
  const sdkRoot = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  const executable = platform === 'win32' ? 'adb.exe' : 'adb';
  if (sdkRoot) return join(sdkRoot, 'platform-tools', executable);
  return platform === 'win32' ? 'adb.exe' : 'adb';
}

export function parseAdbDevices(output: string): AdbDevice[] {
  return output
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [idAndState, ...detailParts] = line.split(/\s+/);
      const [id, stateFromTab] = idAndState.split('\t');
      const state = stateFromTab ?? detailParts.shift() ?? '';
      return {
        id,
        state,
        isEmulator: id.startsWith('emulator-'),
        details: detailParts.join(' ')
      };
    });
}

export async function adb(args: string[], options: { cwd?: string; timeoutMs?: number } = {}): Promise<CommandResult> {
  return runCommand(resolveAdbExecutable(), args, {
    cwd: options.cwd,
    timeoutMs: options.timeoutMs ?? 30_000,
    classificationOnFailure: 'COMMAND_FAILED'
  });
}

export async function listDevices(): Promise<CommandResult> {
  return adb(['devices', '-l']);
}
```

- [ ] **Step 3: Write failing logcat tests**

Create `mcp-server/test/logcat.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { summarizeCrashLogs } from '../src/android/logcat.js';

describe('logcat helpers', () => {
  it('summarizes fatal AndroidRuntime blocks', () => {
    const summary = summarizeCrashLogs('E AndroidRuntime: FATAL EXCEPTION: main\nE AndroidRuntime: Process: com.example.demo, PID: 42\nE AndroidRuntime: java.lang.IllegalStateException: boom\nE AndroidRuntime: at com.example.demo.Main.onCreate(Main.kt:10)\n');
    expect(summary.crashes).toHaveLength(1);
    expect(summary.crashes[0]?.process).toBe('com.example.demo');
    expect(summary.crashes[0]?.exception).toBe('java.lang.IllegalStateException: boom');
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- logcat.test.ts
```

Expected: failure because `src/android/logcat.ts` does not exist.

- [ ] **Step 4: Implement logcat helpers**

Create `mcp-server/src/android/logcat.ts`:

```typescript
export interface CrashSummary {
  process: string | null;
  exception: string | null;
  topFrame: string | null;
  lines: string[];
}

export interface LogSummary {
  crashes: CrashSummary[];
  errorLineCount: number;
}

export function summarizeCrashLogs(output: string): LogSummary {
  const lines = output.split(/\r?\n/);
  const crashes: CrashSummary[] = [];
  let errorLineCount = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (/\bE\b|AndroidRuntime|FATAL EXCEPTION/.test(line)) errorLineCount += 1;
    if (!line.includes('FATAL EXCEPTION')) continue;

    const block = lines.slice(index, index + 20).filter(Boolean);
    const processLine = block.find((entry) => entry.includes('Process:'));
    const exceptionLine = block.find((entry) => /AndroidRuntime:\s+[a-zA-Z0-9_.]+(?:Exception|Error):/.test(entry));
    const topFrameLine = block.find((entry) => entry.includes(' at '));

    crashes.push({
      process: processLine?.match(/Process:\s*([^,\s]+)/)?.[1] ?? null,
      exception: exceptionLine?.replace(/^.*AndroidRuntime:\s*/, '') ?? null,
      topFrame: topFrameLine?.replace(/^.*AndroidRuntime:\s*/, '').trim() ?? null,
      lines: block
    });
  }

  return { crashes, errorLineCount };
}
```

- [ ] **Step 5: Run tests and commit**

Run:

```powershell
npm --prefix mcp-server test -- adb.test.ts logcat.test.ts
npm --prefix mcp-server run build
```

Expected: both commands pass.

Commit:

```powershell
git add mcp-server/src/android/adb.ts mcp-server/src/android/logcat.ts mcp-server/test/adb.test.ts mcp-server/test/logcat.test.ts
git commit -m "feat: add adb and logcat helpers"
```

---

### Task 7: UIAutomator Hierarchy Parser

**Files:**
- Create: `mcp-server/src/android/ui.ts`
- Create: `mcp-server/test/ui.test.ts`

- [ ] **Step 1: Write failing UI tests**

Create `mcp-server/test/ui.test.ts`:

```typescript
import { describe, expect, it } from 'vitest';
import { centerOf, findUiElement, parseBounds, parseUiHierarchy } from '../src/android/ui.js';

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example.demo" content-desc="" bounds="[0,0][1080,1920]">
    <node index="1" text="Login" resource-id="com.example.demo:id/login" class="android.widget.Button" package="com.example.demo" content-desc="Sign in" bounds="[100,200][500,320]" />
  </node>
</hierarchy>`;

describe('UI hierarchy helpers', () => {
  it('parses bounds and center', () => {
    const bounds = parseBounds('[100,200][500,320]');
    expect(bounds).toEqual({ left: 100, top: 200, right: 500, bottom: 320 });
    expect(centerOf(bounds)).toEqual({ x: 300, y: 260 });
  });

  it('finds elements by text, resource id, and content description', () => {
    const nodes = parseUiHierarchy(xml);
    expect(findUiElement(nodes, { text: 'Login' })?.resourceId).toBe('com.example.demo:id/login');
    expect(findUiElement(nodes, { resourceId: 'login' })?.text).toBe('Login');
    expect(findUiElement(nodes, { contentDescription: 'Sign in' })?.className).toBe('android.widget.Button');
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- ui.test.ts
```

Expected: failure because `src/android/ui.ts` does not exist.

- [ ] **Step 2: Implement UI parser**

Create `mcp-server/src/android/ui.ts`:

```typescript
import { XMLParser } from 'fast-xml-parser';

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface UiNode {
  text: string;
  resourceId: string;
  className: string;
  packageName: string;
  contentDescription: string;
  bounds: Bounds;
}

export interface UiQuery {
  text?: string;
  resourceId?: string;
  className?: string;
  contentDescription?: string;
}

export function parseBounds(raw: string): Bounds {
  const match = raw.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
  if (!match) throw new Error(`Invalid bounds: ${raw}`);
  return {
    left: Number(match[1]),
    top: Number(match[2]),
    right: Number(match[3]),
    bottom: Number(match[4])
  };
}

export function centerOf(bounds: Bounds): { x: number; y: number } {
  return {
    x: Math.round((bounds.left + bounds.right) / 2),
    y: Math.round((bounds.top + bounds.bottom) / 2)
  };
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function walk(raw: unknown, output: UiNode[]): void {
  if (!raw || typeof raw !== 'object') return;
  const node = raw as Record<string, unknown>;
  const rawBounds = typeof node.bounds === 'string' ? node.bounds : null;
  if (rawBounds) {
    output.push({
      text: typeof node.text === 'string' ? node.text : '',
      resourceId: typeof node['resource-id'] === 'string' ? node['resource-id'] : '',
      className: typeof node.class === 'string' ? node.class : '',
      packageName: typeof node.package === 'string' ? node.package : '',
      contentDescription: typeof node['content-desc'] === 'string' ? node['content-desc'] : '',
      bounds: parseBounds(rawBounds)
    });
  }
  for (const child of asArray(node.node as unknown[] | unknown | undefined)) {
    walk(child, output);
  }
}

export function parseUiHierarchy(xml: string): UiNode[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: ''
  });
  const parsed = parser.parse(xml) as { hierarchy?: { node?: unknown } };
  const output: UiNode[] = [];
  for (const child of asArray(parsed.hierarchy?.node)) {
    walk(child, output);
  }
  return output;
}

function includesOrEquals(value: string, query: string): boolean {
  return value === query || value.endsWith(`/${query}`) || value.endsWith(`:id/${query}`);
}

export function findUiElement(nodes: UiNode[], query: UiQuery): UiNode | null {
  return nodes.find((node) => {
    if (query.text && node.text !== query.text) return false;
    if (query.resourceId && !includesOrEquals(node.resourceId, query.resourceId)) return false;
    if (query.className && node.className !== query.className) return false;
    if (query.contentDescription && node.contentDescription !== query.contentDescription) return false;
    return true;
  }) ?? null;
}
```

- [ ] **Step 3: Run tests and commit**

Run:

```powershell
npm --prefix mcp-server test -- ui.test.ts
npm --prefix mcp-server run build
```

Expected: both commands pass.

Commit:

```powershell
git add mcp-server/src/android/ui.ts mcp-server/test/ui.test.ts
git commit -m "feat: parse android ui hierarchy"
```

---

### Task 8: MCP Tool Handlers

**Files:**
- Create: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/smoke.test.ts`

- [ ] **Step 1: Extend smoke test for tool registration**

Replace `mcp-server/test/smoke.test.ts` with:

```typescript
import { describe, expect, it } from 'vitest';
import { createServer } from '../src/index.js';
import { jsonText } from '../src/tools/handlers.js';

describe('MCP server bootstrap', () => {
  it('creates the androidbuildmcp server', () => {
    const server = createServer();
    expect(server).toBeDefined();
  });

  it('serializes JSON text content', () => {
    expect(jsonText({ ok: true, value: 1 })).toEqual({
      content: [
        {
          type: 'text',
          text: '{\n  "ok": true,\n  "value": 1\n}'
        }
      ]
    });
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- smoke.test.ts
```

Expected: failure because `src/tools/handlers.ts` does not exist.

- [ ] **Step 2: Implement handler functions**

Create `mcp-server/src/tools/handlers.ts`:

```typescript
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { adb, listDevices, parseAdbDevices } from '../android/adb.js';
import { summarizeCrashLogs } from '../android/logcat.js';
import { centerOf, findUiElement as findParsedUiElement, parseUiHierarchy } from '../android/ui.js';
import { detectProject, findApks } from '../project/gradle.js';
import { runCommand } from '../shared/command.js';
import { fail, ok } from '../shared/result.js';

export function jsonText(payload: unknown): { content: [{ type: 'text'; text: string }] } {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2)
      }
    ]
  };
}

export async function handleDetectProject(input: { cwd: string }) {
  return jsonText(ok({ project: detectProject(input.cwd) }));
}

export async function handleListGradleTasks(input: { cwd: string }) {
  const project = detectProject(input.cwd);
  const result = await runCommand(project.gradleExecutable, ['tasks', '--all'], {
    cwd: project.gradleRoot,
    timeoutMs: 120_000,
    classificationOnFailure: 'GRADLE_BUILD_FAILED'
  });
  return jsonText(result);
}

export async function handleGetAppModules(input: { cwd: string }) {
  const project = detectProject(input.cwd);
  return jsonText(ok({ appModules: project.appModules }));
}

export async function handleRunGradle(input: { cwd: string; args: string[] }) {
  const project = detectProject(input.cwd);
  const result = await runCommand(project.gradleExecutable, input.args, {
    cwd: project.gradleRoot,
    timeoutMs: 180_000,
    classificationOnFailure: 'GRADLE_BUILD_FAILED'
  });
  return jsonText(result);
}

export async function handleAssembleDebug(input: { cwd: string; module?: string }) {
  const project = detectProject(input.cwd);
  const module = input.module ?? project.appModules[0]?.name;
  if (!module) {
    return jsonText(fail('GRADLE_BUILD_FAILED', 'assembleDebug', null, '', 'No Android app module detected', [
      'Pass an explicit module name such as app.',
      'Check whether the project applies com.android.application.'
    ]));
  }
  return jsonText(await runCommand(project.gradleExecutable, [`:${module}:assembleDebug`], {
    cwd: project.gradleRoot,
    timeoutMs: 240_000,
    classificationOnFailure: 'GRADLE_BUILD_FAILED'
  }));
}

export async function handleFindApk(input: { cwd: string; module?: string; variant?: string }) {
  const project = detectProject(input.cwd);
  const module = input.module ?? project.appModules[0]?.name;
  if (!module) {
    return jsonText(fail('APK_NOT_FOUND', 'find apk', null, '', 'No Android app module detected'));
  }
  const apks = findApks(project.gradleRoot, module, input.variant ?? 'debug');
  if (apks.length === 0) {
    return jsonText(fail('APK_NOT_FOUND', 'find apk', null, '', `No APKs found for module ${module}`));
  }
  return jsonText(ok({ apks }));
}

export async function handleListDevices() {
  const result = await listDevices();
  if (!result.ok) return jsonText(result);
  return jsonText(ok({ devices: parseAdbDevices(result.stdout) }));
}

export async function handleInstallApk(input: { deviceId: string; apkPath: string }) {
  return jsonText(await adb(['-s', input.deviceId, 'install', '-r', input.apkPath], { timeoutMs: 120_000 }));
}

export async function handleLaunchApp(input: { deviceId: string; packageName: string; activity?: string }) {
  const args = input.activity
    ? ['-s', input.deviceId, 'shell', 'am', 'start', '-n', `${input.packageName}/${input.activity}`]
    : ['-s', input.deviceId, 'shell', 'monkey', '-p', input.packageName, '-c', 'android.intent.category.LAUNCHER', '1'];
  return jsonText(await adb(args, { timeoutMs: 30_000 }));
}

export async function handleCaptureLogcat(input: { deviceId: string; packageName?: string; lines?: number }) {
  const lineCount = String(input.lines ?? 400);
  const result = await adb(['-s', input.deviceId, 'logcat', '-d', '-t', lineCount], { timeoutMs: 30_000 });
  if (!result.ok) return jsonText(result);
  const filtered = input.packageName
    ? result.stdout.split(/\r?\n/).filter((line) => line.includes(input.packageName!) || line.includes('AndroidRuntime')).join('\n')
    : result.stdout;
  return jsonText(ok({ logcat: filtered, summary: summarizeCrashLogs(filtered) }));
}

export async function handleScreenshot(input: { deviceId: string; outputPath: string }) {
  mkdirSync(dirname(input.outputPath), { recursive: true });
  const remotePath = '/sdcard/androidbuildmcp-screenshot.png';
  const capture = await adb(['-s', input.deviceId, 'shell', 'screencap', '-p', remotePath], { timeoutMs: 30_000 });
  if (!capture.ok) return jsonText(capture);
  const pull = await adb(['-s', input.deviceId, 'pull', remotePath, input.outputPath], { timeoutMs: 30_000 });
  if (!pull.ok) return jsonText(pull);
  return jsonText(ok({ path: input.outputPath }));
}

export async function handleDumpUiHierarchy(input: { deviceId: string; outputPath: string }) {
  mkdirSync(dirname(input.outputPath), { recursive: true });
  const remotePath = '/sdcard/window_dump.xml';
  const dump = await adb(['-s', input.deviceId, 'shell', 'uiautomator', 'dump', remotePath], { timeoutMs: 30_000 });
  if (!dump.ok) return jsonText(dump);
  const cat = await adb(['-s', input.deviceId, 'shell', 'cat', remotePath], { timeoutMs: 30_000 });
  if (!cat.ok) return jsonText(cat);
  writeFileSync(input.outputPath, cat.stdout, 'utf8');
  return jsonText(ok({ path: input.outputPath, nodes: parseUiHierarchy(cat.stdout).length }));
}

export async function handleFindUiElement(input: { hierarchyPath: string; text?: string; resourceId?: string; className?: string; contentDescription?: string }) {
  const xml = readFileSync(input.hierarchyPath, 'utf8');
  const element = findParsedUiElement(parseUiHierarchy(xml), input);
  if (!element) {
    return jsonText(fail('UI_ELEMENT_NOT_FOUND', 'find ui element', null, '', `No matching element in ${input.hierarchyPath}`, [
      'Capture a fresh screenshot and hierarchy.',
      'For Compose UI, verify that text, contentDescription, or testTagsAsResourceId exposes a stable handle.'
    ]));
  }
  return jsonText(ok({ element, center: centerOf(element.bounds) }));
}

export async function handleTap(input: { deviceId: string; x: number; y: number }) {
  return jsonText(await adb(['-s', input.deviceId, 'shell', 'input', 'tap', String(input.x), String(input.y)], { timeoutMs: 15_000 }));
}

export async function handleTapElement(input: { deviceId: string; hierarchyPath: string; text?: string; resourceId?: string; className?: string; contentDescription?: string }) {
  const xml = readFileSync(input.hierarchyPath, 'utf8');
  const element = findParsedUiElement(parseUiHierarchy(xml), input);
  if (!element) return jsonText(fail('UI_ELEMENT_NOT_FOUND', 'tap element', null, '', 'Element was not found'));
  const center = centerOf(element.bounds);
  return handleTap({ deviceId: input.deviceId, x: center.x, y: center.y });
}

export async function handleTypeText(input: { deviceId: string; text: string }) {
  const escaped = input.text.replace(/ /g, '%s');
  return jsonText(await adb(['-s', input.deviceId, 'shell', 'input', 'text', escaped], { timeoutMs: 15_000 }));
}

export async function handleSwipe(input: { deviceId: string; x1: number; y1: number; x2: number; y2: number; durationMs?: number }) {
  return jsonText(await adb(['-s', input.deviceId, 'shell', 'input', 'swipe', String(input.x1), String(input.y1), String(input.x2), String(input.y2), String(input.durationMs ?? 300)], { timeoutMs: 15_000 }));
}

export async function handlePressKey(input: { deviceId: string; keyCode: string }) {
  return jsonText(await adb(['-s', input.deviceId, 'shell', 'input', 'keyevent', input.keyCode], { timeoutMs: 15_000 }));
}
```

- [ ] **Step 3: Register tools in MCP server**

Replace `mcp-server/src/index.ts` with:

```typescript
#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  handleAssembleDebug,
  handleCaptureLogcat,
  handleDetectProject,
  handleDumpUiHierarchy,
  handleFindApk,
  handleFindUiElement,
  handleGetAppModules,
  handleInstallApk,
  handleLaunchApp,
  handleListDevices,
  handleListGradleTasks,
  handlePressKey,
  handleRunGradle,
  handleScreenshot,
  handleSwipe,
  handleTap,
  handleTapElement,
  handleTypeText
} from './tools/handlers.js';

export function createServer(): McpServer {
  const server = new McpServer({
    name: 'androidbuildmcp',
    version: '0.1.0'
  });

  server.registerTool('detect_project', {
    description: 'Detect Gradle root, app modules, Gradle executable, and applicationId candidates.',
    inputSchema: { cwd: z.string() }
  }, handleDetectProject);

  server.registerTool('list_gradle_tasks', {
    description: 'Run Gradle tasks --all for the detected project.',
    inputSchema: { cwd: z.string() }
  }, handleListGradleTasks);

  server.registerTool('get_app_modules', {
    description: 'Return detected Android application modules.',
    inputSchema: { cwd: z.string() }
  }, handleGetAppModules);

  server.registerTool('run_gradle', {
    description: 'Run an explicit Gradle argument array in the detected Gradle root.',
    inputSchema: { cwd: z.string(), args: z.array(z.string()) }
  }, handleRunGradle);

  server.registerTool('assemble_debug', {
    description: 'Build the debug APK for an Android app module.',
    inputSchema: { cwd: z.string(), module: z.string().optional() }
  }, handleAssembleDebug);

  server.registerTool('run_unit_tests', {
    description: 'Run unit tests through Gradle.',
    inputSchema: { cwd: z.string(), module: z.string().optional() }
  }, (input) => handleRunGradle({ cwd: input.cwd, args: input.module ? [`:${input.module}:testDebugUnitTest`] : ['testDebugUnitTest'] }));

  server.registerTool('run_instrumented_tests', {
    description: 'Run Android instrumentation tests through Gradle.',
    inputSchema: { cwd: z.string(), module: z.string().optional() }
  }, (input) => handleRunGradle({ cwd: input.cwd, args: input.module ? [`:${input.module}:connectedDebugAndroidTest`] : ['connectedDebugAndroidTest'] }));

  server.registerTool('find_apk', {
    description: 'Find built APK artifacts for a module and variant.',
    inputSchema: { cwd: z.string(), module: z.string().optional(), variant: z.string().optional() }
  }, handleFindApk);

  server.registerTool('list_devices', {
    description: 'List connected Android devices through adb devices -l.',
    inputSchema: {}
  }, handleListDevices);

  server.registerTool('get_device_info', {
    description: 'Return basic Android device properties.',
    inputSchema: { deviceId: z.string() }
  }, (input) => handleRunGradle({ cwd: process.cwd(), args: ['--version'] }).then(() => handleListDevices()));

  server.registerTool('install_apk', {
    description: 'Install an APK on a specific device.',
    inputSchema: { deviceId: z.string(), apkPath: z.string() }
  }, handleInstallApk);

  server.registerTool('launch_app', {
    description: 'Launch an app by package name and optional activity.',
    inputSchema: { deviceId: z.string(), packageName: z.string(), activity: z.string().optional() }
  }, handleLaunchApp);

  server.registerTool('capture_logcat', {
    description: 'Capture bounded logcat output and summarize crash lines.',
    inputSchema: { deviceId: z.string(), packageName: z.string().optional(), lines: z.number().int().positive().optional() }
  }, handleCaptureLogcat);

  server.registerTool('screenshot', {
    description: 'Capture a PNG screenshot artifact from a device.',
    inputSchema: { deviceId: z.string(), outputPath: z.string() }
  }, handleScreenshot);

  server.registerTool('dump_ui_hierarchy', {
    description: 'Dump UIAutomator hierarchy XML to an artifact path.',
    inputSchema: { deviceId: z.string(), outputPath: z.string() }
  }, handleDumpUiHierarchy);

  server.registerTool('find_ui_element', {
    description: 'Find one UI element in a saved UIAutomator hierarchy XML artifact.',
    inputSchema: {
      hierarchyPath: z.string(),
      text: z.string().optional(),
      resourceId: z.string().optional(),
      className: z.string().optional(),
      contentDescription: z.string().optional()
    }
  }, handleFindUiElement);

  server.registerTool('tap', {
    description: 'Tap raw screen coordinates on a device.',
    inputSchema: { deviceId: z.string(), x: z.number().int(), y: z.number().int() }
  }, handleTap);

  server.registerTool('tap_element', {
    description: 'Find an element in hierarchy XML and tap its bounds center.',
    inputSchema: {
      deviceId: z.string(),
      hierarchyPath: z.string(),
      text: z.string().optional(),
      resourceId: z.string().optional(),
      className: z.string().optional(),
      contentDescription: z.string().optional()
    }
  }, handleTapElement);

  server.registerTool('type_text', {
    description: 'Type text through adb input text.',
    inputSchema: { deviceId: z.string(), text: z.string() }
  }, handleTypeText);

  server.registerTool('swipe', {
    description: 'Swipe between two raw coordinate points.',
    inputSchema: { deviceId: z.string(), x1: z.number().int(), y1: z.number().int(), x2: z.number().int(), y2: z.number().int(), durationMs: z.number().int().positive().optional() }
  }, handleSwipe);

  server.registerTool('press_key', {
    description: 'Press an Android key event code.',
    inputSchema: { deviceId: z.string(), keyCode: z.string() }
  }, handlePressKey);

  return server;
}

export async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
```

- [ ] **Step 4: Run tests and fix type errors**

Run:

```powershell
npm --prefix mcp-server test
npm --prefix mcp-server run build
```

Expected: both commands pass. If TypeScript reports a handler signature mismatch, adjust only the function type annotations while preserving the tool names and input schemas listed above.

- [ ] **Step 5: Commit MCP tool registration**

```powershell
git add mcp-server/src/index.ts mcp-server/src/tools/handlers.ts mcp-server/test/smoke.test.ts
git commit -m "feat: register android mcp tools"
```

---

### Task 9: Safety Corrections, Device Info, And Logcat Sessions

**Files:**
- Modify: `mcp-server/src/tools/handlers.ts`
- Modify: `mcp-server/src/index.ts`
- Modify: `mcp-server/test/adb.test.ts`
- Modify: `mcp-server/test/logcat.test.ts`

- [ ] **Step 1: Add tests for explicit destructive behavior and device info**

Add this import at the top of `mcp-server/test/adb.test.ts`:

```typescript
import { buildDeviceInfoArgs, buildPackageActionArgs } from '../src/tools/handlers.js';
```

Append this describe block to `mcp-server/test/adb.test.ts`:

```typescript

describe('ADB command argument builders', () => {
  it('builds device info args without Gradle dependency', () => {
    expect(buildDeviceInfoArgs('emulator-5554')).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'getprop'
    ]);
  });

  it('builds explicit package action args', () => {
    expect(buildPackageActionArgs('emulator-5554', 'clear', 'com.example.demo')).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'pm',
      'clear',
      'com.example.demo'
    ]);
    expect(buildPackageActionArgs('emulator-5554', 'uninstall', 'com.example.demo')).toEqual([
      '-s',
      'emulator-5554',
      'uninstall',
      'com.example.demo'
    ]);
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- adb.test.ts
```

Expected: failure because the builders are not exported.

- [ ] **Step 2: Add logcat session argument tests**

Add this import at the top of `mcp-server/test/logcat.test.ts`:

```typescript
import { buildLogcatCaptureArgs, buildLogcatStreamArgs } from '../src/tools/handlers.js';
```

Append this describe block to `mcp-server/test/logcat.test.ts`:

```typescript

describe('logcat command argument builders', () => {
  it('builds capture args with a bounded line count', () => {
    expect(buildLogcatCaptureArgs('emulator-5554', 250)).toEqual([
      '-s',
      'emulator-5554',
      'logcat',
      '-d',
      '-t',
      '250'
    ]);
  });

  it('builds stream args', () => {
    expect(buildLogcatStreamArgs('emulator-5554')).toEqual([
      '-s',
      'emulator-5554',
      'logcat'
    ]);
  });
});
```

Run:

```powershell
npm --prefix mcp-server test -- logcat.test.ts
```

Expected: failure because the builders are not exported.

- [ ] **Step 3: Add imports, builders, and handlers**

In `mcp-server/src/tools/handlers.ts`, replace the existing `node:fs` import:

```typescript
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
```

Add this import directly after the `node:fs` import:

```typescript
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
```

Replace the existing ADB import with:

```typescript
import { adb, listDevices, parseAdbDevices, resolveAdbExecutable } from '../android/adb.js';
```

Add this session map after the imports:

```typescript
const logcatSessions = new Map<string, ChildProcessWithoutNullStreams>();
```

Replace the first line inside `handleCaptureLogcat`:

```typescript
  const result = await adb(['-s', input.deviceId, 'logcat', '-d', '-t', lineCount], { timeoutMs: 30_000 });
```

with:

```typescript
  const result = await adb(buildLogcatCaptureArgs(input.deviceId, Number(lineCount)), { timeoutMs: 30_000 });
```

Append these exports to `mcp-server/src/tools/handlers.ts`:

```typescript

export function buildDeviceInfoArgs(deviceId: string): string[] {
  return ['-s', deviceId, 'shell', 'getprop'];
}

export function buildPackageActionArgs(deviceId: string, action: 'clear' | 'uninstall', packageName: string): string[] {
  if (action === 'clear') {
    return ['-s', deviceId, 'shell', 'pm', 'clear', packageName];
  }
  return ['-s', deviceId, 'uninstall', packageName];
}

export async function handleGetDeviceInfo(input: { deviceId: string }) {
  const result = await adb(buildDeviceInfoArgs(input.deviceId), { timeoutMs: 30_000 });
  if (!result.ok) return jsonText(result);
  const properties = Object.fromEntries(
    result.stdout
      .split(/\r?\n/)
      .map((line) => line.match(/^\[([^\]]+)\]: \[([^\]]*)\]$/))
      .filter((match): match is RegExpMatchArray => Boolean(match))
      .map((match) => [match[1], match[2]])
  );
  return jsonText(ok({ properties }));
}

export async function handleClearAppData(input: { deviceId: string; packageName: string }) {
  return jsonText(await adb(buildPackageActionArgs(input.deviceId, 'clear', input.packageName), { timeoutMs: 30_000 }));
}

export async function handleUninstallApp(input: { deviceId: string; packageName: string }) {
  return jsonText(await adb(buildPackageActionArgs(input.deviceId, 'uninstall', input.packageName), { timeoutMs: 60_000 }));
}

export function buildLogcatCaptureArgs(deviceId: string, lines: number): string[] {
  return ['-s', deviceId, 'logcat', '-d', '-t', String(lines)];
}

export function buildLogcatStreamArgs(deviceId: string): string[] {
  return ['-s', deviceId, 'logcat'];
}

export async function handleStartLogcat(input: { sessionId: string; deviceId: string; outputPath: string }) {
  if (logcatSessions.has(input.sessionId)) {
    return jsonText(fail('COMMAND_FAILED', 'start logcat', null, '', `Session ${input.sessionId} already exists`, [
      'Stop the existing session before starting another session with the same id.'
    ]));
  }

  mkdirSync(dirname(input.outputPath), { recursive: true });
  const stream = createWriteStream(input.outputPath, { flags: 'a' });
  const child = spawn(resolveAdbExecutable(), buildLogcatStreamArgs(input.deviceId), {
    shell: false,
    windowsHide: true
  });
  child.stdout.pipe(stream);
  child.stderr.pipe(stream);
  logcatSessions.set(input.sessionId, child);

  child.on('close', () => {
    stream.end();
    logcatSessions.delete(input.sessionId);
  });

  return jsonText(ok({ sessionId: input.sessionId, pid: child.pid ?? null, outputPath: input.outputPath }));
}

export async function handleStopLogcat(input: { sessionId: string }) {
  const child = logcatSessions.get(input.sessionId);
  if (!child) {
    return jsonText(fail('COMMAND_FAILED', 'stop logcat', null, '', `Session ${input.sessionId} does not exist`));
  }
  child.kill('SIGTERM');
  logcatSessions.delete(input.sessionId);
  return jsonText(ok({ sessionId: input.sessionId, stopped: true }));
}
```

- [ ] **Step 4: Register corrected tools**

In `mcp-server/src/index.ts`, import the new handlers:

```typescript
  handleClearAppData,
  handleGetDeviceInfo,
  handleStartLogcat,
  handleStopLogcat,
  handleUninstallApp,
```

Replace the current `get_device_info` registration with:

```typescript
  server.registerTool('get_device_info', {
    description: 'Return Android device properties from adb shell getprop.',
    inputSchema: { deviceId: z.string() }
  }, handleGetDeviceInfo);
```

Add explicit destructive tool registrations after `launch_app`:

```typescript
  server.registerTool('clear_app_data', {
    description: 'Explicitly clear app data for a package on a specific device.',
    inputSchema: { deviceId: z.string(), packageName: z.string() }
  }, handleClearAppData);

  server.registerTool('uninstall_app', {
    description: 'Explicitly uninstall a package from a specific device.',
    inputSchema: { deviceId: z.string(), packageName: z.string() }
  }, handleUninstallApp);
```

Add logcat session tool registrations before `capture_logcat`:

```typescript
  server.registerTool('start_logcat', {
    description: 'Start a tracked long-running logcat session and write output to a file.',
    inputSchema: { sessionId: z.string(), deviceId: z.string(), outputPath: z.string() }
  }, handleStartLogcat);

  server.registerTool('stop_logcat', {
    description: 'Stop a tracked long-running logcat session.',
    inputSchema: { sessionId: z.string() }
  }, handleStopLogcat);
```

- [ ] **Step 5: Run tests and commit**

Run:

```powershell
npm --prefix mcp-server test -- adb.test.ts logcat.test.ts
npm --prefix mcp-server run build
```

Expected: both commands pass.

Commit:

```powershell
git add mcp-server/src/index.ts mcp-server/src/tools/handlers.ts mcp-server/test/adb.test.ts mcp-server/test/logcat.test.ts
git commit -m "feat: add explicit android app safety and logcat tools"
```

---

### Task 10: Validation, Local Build, And Phase 1 Smoke Notes

**Files:**
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-07-07-build-android-apps-design.md`
- Modify: `docs/superpowers/specs/2026-07-07-build-android-apps-rationale.md`

- [ ] **Step 1: Update README with Phase 1 verification**

Append to `README.md`:

```markdown

## Phase 1 Verification

Run static verification:

```powershell
npm --prefix mcp-server install
npm --prefix mcp-server test
npm --prefix mcp-server run build
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps\.worktrees\phase1-debugger-core
```

Run a live Android smoke test only when Android SDK and a device or emulator are available:

1. Open a Native Android project.
2. Build this MCP server with `npm --prefix C:\Users\Jaewon\plugins\build-android-apps\mcp-server run build`.
3. Ask Codex to use Build Android Apps to detect the project.
4. Confirm `list_devices` returns the intended `deviceId`.
5. Build with `assemble_debug`.
6. Install with `install_apk`.
7. Launch with `launch_app`.
8. Capture `capture_logcat`, `screenshot`, and `dump_ui_hierarchy`.
9. Find and tap one visible UI element with `find_ui_element` and `tap_element`.
```

- [ ] **Step 2: Mark docs as implementation-ready**

In `docs/superpowers/specs/2026-07-07-build-android-apps-design.md`, change:

```markdown
Status: Draft for user review
```

to:

```markdown
Status: Approved for Phase 1 implementation
```

In `docs/superpowers/specs/2026-07-07-build-android-apps-rationale.md`, change:

```markdown
Status: Companion rationale draft for user review
```

to:

```markdown
Status: Approved companion rationale for Phase 1 implementation
```

- [ ] **Step 3: Run full verification**

Run:

```powershell
npm --prefix mcp-server test
npm --prefix mcp-server run build
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps\.worktrees\phase1-debugger-core
git status --short
```

Expected:

```text
Vitest tests pass.
TypeScript build passes.
Plugin validation passed: C:\Users\Jaewon\plugins\build-android-apps
git status shows only the README and docs changes before commit.
```

- [ ] **Step 4: Commit validation docs**

```powershell
git add README.md docs/superpowers/specs/2026-07-07-build-android-apps-design.md docs/superpowers/specs/2026-07-07-build-android-apps-rationale.md
git commit -m "docs: document phase 1 verification"
```

---

## Final Verification

Run these commands before reporting Phase 1 complete:

```powershell
npm --prefix mcp-server test
npm --prefix mcp-server run build
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps
git log --oneline --decorate -5
git status --short
```

Expected:

- All Vitest tests pass.
- TypeScript build passes.
- Plugin validation passes.
- Recent commits show the task commits from this plan.
- Working tree is clean.

Live Android verification requires Android SDK platform-tools and a connected device or emulator. If no device is available, report that live device smoke testing was not run and include the static verification output.

## Spec Coverage Self-Review

- Plugin metadata: Task 1.
- Phase 1 skills: Task 2.
- Node/TypeScript MCP server: Task 3.
- Personal marketplace path: Task 3.5.
- Structured errors, timeout, output truncation, secret masking: Task 4.
- Gradle root, module, applicationId, APK detection: Task 5.
- ADB devices and logcat crash summary: Task 6.
- UIAutomator XML parsing and element matching: Task 7.
- MCP tool registration: Task 8.
- Explicit destructive tools, device info, and start/stop logcat sessions: Task 9.
- Plugin validation and smoke test documentation: Task 10.

No task implements browser mirroring, Compose instrumentation automation, Perfetto, LeakCanary heap analysis, release signing automation, React Native, Flutter, or Kotlin Multiplatform support because those are outside Phase 1.
