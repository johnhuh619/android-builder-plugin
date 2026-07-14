import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { createServer, isCliEntrypoint } from '../src/index.js';
import {
  handleAssembleDebug,
  handleClearSessionDefaults,
  handleDetectProject,
  gradleTaskForModule,
  handleDumpUiHierarchy,
  handleFindApk,
  handleFindUiElement,
  handleGetAppModules,
  handleGetSessionDefaults,
  handleListGradleTasks,
  handleRunGradle,
  handleScreenshot,
  handleSetSessionDefaults,
  handleStartLogcat,
  handleStopLogcat,
  handleTapElement,
  jsonText,
  emulatorStatusInput,
  resolveEmulatorStatusAvdName,
  startLogcatSession
} from '../src/tools/handlers.js';

function parseJsonText(result: ReturnType<typeof jsonText>) {
  return JSON.parse(result.content[0].text) as Record<string, unknown>;
}

describe('MCP server bootstrap', () => {
  it('creates the androidbuildmcp server', () => {
    const server = createServer();
    expect(server).toBeDefined();
  });

  it('registers the backwards-compatible Phase 3A MCP tool set', () => {
    const server = createServer() as unknown as { _registeredTools: Record<string, unknown> };

    expect(Object.keys(server._registeredTools).sort()).toEqual(
      [
        'android_doctor',
        'apply_performance_setup',
        'assemble_debug',
        'capture_logcat',
        'capture_perfetto_trace',
        'clear_app_data',
        'clear_session_defaults',
        'detect_project',
        'dump_ui_hierarchy',
        'find_apk',
        'find_ui_element',
        'get_browser_mirror_status',
        'get_app_modules',
        'get_device_info',
        'get_emulator_status',
        'get_session_defaults',
        'install_apk',
        'inspect_performance_project',
        'launch_app',
        'list_avds',
        'list_devices',
        'list_gradle_tasks',
        'press_key',
        'plan_performance_setup',
        'run_gradle',
        'run_instrumented_tests',
        'run_performance_session',
        'run_unit_tests',
        'scaffold_compose_app',
        'screenshot',
        'set_session_defaults',
        'start_browser_mirror',
        'ensure_emulator',
        'start_logcat',
        'stop_browser_mirror',
        'stop_emulator',
        'stop_logcat',
        'swipe',
        'tap',
        'tap_element',
        'type_text',
        'uninstall_app',
        'update_performance_baseline',
        'wipe_emulator'
      ].sort()
    );
    expect(Object.keys(server._registeredTools)).toHaveLength(44);
  });

  it('enforces explicit nonblank AVD names while status may use defaults', () => {
    const server = createServer() as unknown as {
      _registeredTools: Record<string, { inputSchema: { safeParse(input: unknown): { success: boolean } } }>;
    };
    const tools = server._registeredTools;

    expect(tools.ensure_emulator!.inputSchema.safeParse({ avdName: '   ' }).success).toBe(false);
    expect(tools.stop_emulator!.inputSchema.safeParse({ avdName: '   ' }).success).toBe(false);
    expect(
      tools.wipe_emulator!.inputSchema.safeParse({ avdName: '   ', confirmation: 'WIPE:   ' }).success
    ).toBe(false);
    expect(tools.get_emulator_status!.inputSchema.safeParse({}).success).toBe(true);
    expect(tools.get_emulator_status!.inputSchema.safeParse({ avdName: '   ' }).success).toBe(false);
  });

  it('resolves emulator status AVD from explicit input before the session default', () => {
    const stored = { variant: 'debug', avdName: 'Session_API_35' };

    expect(resolveEmulatorStatusAvdName('Explicit_API_36', stored)).toBe('Explicit_API_36');
    expect(resolveEmulatorStatusAvdName(undefined, stored)).toBe('Session_API_35');
    expect(resolveEmulatorStatusAvdName(undefined, null)).toBeUndefined();
  });

  it('preserves an explicitly blank status AVD for direct-boundary rejection', () => {
    const stored = { variant: 'debug', avdName: 'Session_API_35' };

    expect(emulatorStatusInput('', stored)).toEqual({ avdName: '' });
    expect(emulatorStatusInput(undefined, stored)).toEqual({ avdName: 'Session_API_35' });
    expect(emulatorStatusInput(undefined, null)).toEqual({});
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

  it('keeps prior session defaults when replacement validation fails', async () => {
    await handleClearSessionDefaults();

    try {
      expect(parseJsonText(await handleSetSessionDefaults({ variant: 'release' }))).toMatchObject({
        ok: true,
        defaults: { variant: 'release' }
      });

      expect(parseJsonText(await handleSetSessionDefaults({ variant: ' ' }))).toMatchObject({
        ok: false,
        classification: 'SESSION_INVALID'
      });
      expect(parseJsonText(await handleGetSessionDefaults())).toEqual({
        ok: true,
        defaults: { variant: 'release' }
      });
    } finally {
      await handleClearSessionDefaults();
    }
  });

  it('detects CLI entrypoint from file URLs and local paths', () => {
    const entrypointPath = resolve('dist/index.js');
    const metaUrl = pathToFileURL(entrypointPath).href;

    expect(isCliEntrypoint(metaUrl, entrypointPath)).toBe(true);
  });

  it('does not detect different paths as CLI entrypoints', () => {
    const entrypointPath = resolve('dist/index.js');
    const differentPath = resolve('dist/other.js');
    const metaUrl = pathToFileURL(entrypointPath).href;

    expect(isCliEntrypoint(metaUrl, differentPath)).toBe(false);
  });

  it('detects win32 CLI entrypoints when path casing differs', () => {
    const entrypointPath = resolve('dist/index.js');
    const metaUrl = pathToFileURL(entrypointPath.toUpperCase()).href;

    expect(isCliEntrypoint(metaUrl, entrypointPath.toLowerCase(), 'win32')).toBe(true);
  });

  it('formats Gradle task paths for root and nested modules', () => {
    expect(gradleTaskForModule(undefined, 'assembleDebug')).toBe('assembleDebug');
    expect(gradleTaskForModule(':', 'assembleDebug')).toBe('assembleDebug');
    expect(gradleTaskForModule('app', 'assembleDebug')).toBe(':app:assembleDebug');
    expect(gradleTaskForModule('feature/chat', 'testDebugUnitTest')).toBe(':feature:chat:testDebugUnitTest');
    expect(gradleTaskForModule(':feature:chat', 'connectedDebugAndroidTest')).toBe(
      ':feature:chat:connectedDebugAndroidTest'
    );
  });

  it('returns JSON failure when find_ui_element hierarchy path is unavailable', async () => {
    const result = parseJsonText(
      await handleFindUiElement({
        hierarchyPath: resolve('missing-hierarchy.xml'),
        text: 'Login'
      })
    );

    expect(result.ok).toBe(false);
    expect(result.classification).toBe('UI_HIERARCHY_UNAVAILABLE');
  });

  it('returns JSON failure when find_ui_element hierarchy file is not UIAutomator XML', async () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const hierarchyPath = resolve(tempDir, 'invalid-hierarchy.xml');
    writeFileSync(hierarchyPath, '<not-hierarchy><item text="Login" /></not-hierarchy>', 'utf8');

    const result = parseJsonText(
      await handleFindUiElement({
        hierarchyPath,
        text: 'Login'
      })
    );

    expect(result.ok).toBe(false);
    expect(result.classification).toBe('UI_HIERARCHY_UNAVAILABLE');
  });

  it('returns JSON failure when tap_element hierarchy path is unavailable', async () => {
    const result = parseJsonText(
      await handleTapElement({
        deviceId: 'emulator-5554',
        hierarchyPath: resolve('missing-hierarchy.xml'),
        text: 'Login'
      })
    );

    expect(result.ok).toBe(false);
    expect(result.classification).toBe('UI_HIERARCHY_UNAVAILABLE');
  });

  it('returns JSON failures instead of throwing when project cwd is unavailable', async () => {
    const missingCwd = resolve(tmpdir(), `missing-androidbuildmcp-${process.pid}-${Date.now()}`);
    const calls = [
      () => handleDetectProject({ cwd: missingCwd }),
      () => handleListGradleTasks({ cwd: missingCwd }),
      () => handleGetAppModules({ cwd: missingCwd }),
      () => handleRunGradle({ cwd: missingCwd, args: ['tasks'] }),
      () => handleAssembleDebug({ cwd: missingCwd }),
      () => handleFindApk({ cwd: missingCwd })
    ];

    for (const call of calls) {
      const result = parseJsonText(await call());

      expect(result.ok).toBe(false);
      expect(result.classification).toBe('GRADLE_NOT_FOUND');
    }
  });

  it('refuses to overwrite screenshot artifact output files before running adb', async () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const outputPath = resolve(tempDir, 'screen.png');
    writeFileSync(outputPath, 'existing', 'utf8');

    try {
      const result = parseJsonText(
        await handleScreenshot({
          deviceId: 'emulator-5554',
          outputPath
        })
      );

      expect(result.ok).toBe(false);
      expect(result.classification).toBe('ARTIFACT_EXISTS');
      expect(result.stderrTail).toContain('Refusing to overwrite existing artifact');
      expect(readFileSync(outputPath, 'utf8')).toBe('existing');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite UI hierarchy artifact output files before running adb', async () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const outputPath = resolve(tempDir, 'hierarchy.xml');
    writeFileSync(outputPath, '<existing />', 'utf8');

    try {
      const result = parseJsonText(
        await handleDumpUiHierarchy({
          deviceId: 'emulator-5554',
          outputPath
        })
      );

      expect(result.ok).toBe(false);
      expect(result.classification).toBe('ARTIFACT_EXISTS');
      expect(result.stderrTail).toContain('Refusing to overwrite existing artifact');
      expect(readFileSync(outputPath, 'utf8')).toBe('<existing />');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('refuses to overwrite logcat session artifact output files before spawning adb', async () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const outputPath = resolve(tempDir, 'logcat.txt');
    writeFileSync(outputPath, 'existing', 'utf8');

    try {
      const result = parseJsonText(
        await handleStartLogcat({
          sessionId: 'session-existing-output',
          deviceId: 'emulator-5554',
          outputPath
        })
      );

      expect(result.ok).toBe(false);
      expect(result.classification).toBe('ARTIFACT_EXISTS');
      expect(result.stderrTail).toContain('Refusing to overwrite existing artifact');
      expect(readFileSync(outputPath, 'utf8')).toBe('existing');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('returns JSON failure when stopping an unknown logcat session', async () => {
    const result = parseJsonText(await handleStopLogcat({ sessionId: 'missing-session' }));

    expect(result.ok).toBe(false);
    expect(result.classification).toBe('COMMAND_FAILED');
  });

  it('starts and stops a logcat session after the process and output stream close', async () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const outputPath = resolve(tempDir, 'logcat.txt');
    const sessionId = `session-lifecycle-${process.pid}-${Date.now()}`;

    try {
      const start = parseJsonText(
        await startLogcatSession(
          {
            sessionId,
            deviceId: 'emulator-5554',
            outputPath
          },
          () => {
            const stdout = new PassThrough();
            const stderr = new PassThrough();
            const child = Object.assign(new PassThrough(), {
              stdout,
              stderr,
              pid: 12345,
              exitCode: null as number | null,
              signalCode: null as NodeJS.Signals | null,
              kill: () => {
                setTimeout(() => {
                  stdout.write('closed\n');
                  stdout.end();
                  stderr.end();
                  child.exitCode = 0;
                  child.emit('close', 0, null);
                }, 150);
                return true;
              }
            });

            queueMicrotask(() => {
              child.emit('spawn');
              stdout.write('ready\n');
            });

            return child as unknown as ReturnType<typeof spawn>;
          }
        )
      );

      expect(start.ok).toBe(true);

      const stop = parseJsonText(await handleStopLogcat({ sessionId }));

      expect(stop.ok).toBe(true);
      expect(stop.stopped).toBe(true);
      const output = readFileSync(outputPath, 'utf8');
      expect(output).toContain('ready');
      expect(output).toContain('closed');
    } finally {
      await handleStopLogcat({ sessionId });
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('returns JSON failure and removes output when logcat exits before becoming stable', async () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const outputPath = resolve(tempDir, 'logcat.txt');

    try {
      const result = parseJsonText(
        await startLogcatSession(
          {
            sessionId: `fast-exit-${process.pid}-${Date.now()}`,
            deviceId: 'emulator-5554',
            outputPath
          },
          () =>
            spawn(process.execPath, ['-e', 'process.stderr.write("offline\\n"); process.exit(1);'], {
              windowsHide: true
            })
        )
      );

      expect(result.ok).toBe(false);
      expect(result.classification).toBe('COMMAND_FAILED');
      expect(existsSync(outputPath)).toBe(false);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('does not delete a logcat output file created during exclusive open race', async () => {
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const outputPath = resolve(tempDir, 'logcat.txt');

    try {
      const result = parseJsonText(
        await startLogcatSession(
          {
            sessionId: `race-output-${process.pid}-${Date.now()}`,
            deviceId: 'emulator-5554',
            outputPath
          },
          () =>
            spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], {
              windowsHide: true
            }),
          {
            beforeOpenStream: () => writeFileSync(outputPath, 'external', 'utf8')
          }
        )
      );

      expect(result.ok).toBe(false);
      expect(result.classification).toBe('ARTIFACT_EXISTS');
      expect(readFileSync(outputPath, 'utf8')).toBe('external');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('returns JSON failure and removes output when logcat adb process cannot spawn', async () => {
    const originalAndroidHome = process.env.ANDROID_HOME;
    const originalAndroidSdkRoot = process.env.ANDROID_SDK_ROOT;
    const tempDir = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-'));
    const outputPath = resolve(tempDir, 'logcat.txt');

    process.env.ANDROID_HOME = resolve(tempDir, 'missing-sdk');
    delete process.env.ANDROID_SDK_ROOT;

    try {
      const result = parseJsonText(
        await handleStartLogcat({
          sessionId: `spawn-failure-${process.pid}-${Date.now()}`,
          deviceId: 'emulator-5554',
          outputPath
        })
      );

      expect(result.ok).toBe(false);
      expect(result.classification).toBe('COMMAND_FAILED');
      expect(existsSync(outputPath)).toBe(false);
    } finally {
      if (originalAndroidHome === undefined) {
        delete process.env.ANDROID_HOME;
      } else {
        process.env.ANDROID_HOME = originalAndroidHome;
      }

      if (originalAndroidSdkRoot === undefined) {
        delete process.env.ANDROID_SDK_ROOT;
      } else {
        process.env.ANDROID_SDK_ROOT = originalAndroidSdkRoot;
      }

      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
