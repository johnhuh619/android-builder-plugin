import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptionsWithoutStdio } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createWriteStream, readFileSync, type WriteStream } from 'node:fs';
import { adb, listDevices, parseAdbDevices, resolveAdbExecutable, type AdbDevice } from '../android/adb.js';
import { listAvds } from '../android/avd.js';
import { ensureEmulator, getEmulatorStatus, stopEmulator, wipeEmulator } from '../android/emulator.js';
import { summarizeCrashLogs } from '../android/logcat.js';
import { centerOf, findUiElement as findParsedUiElement, parseUiHierarchy } from '../android/ui.js';
import { runAndroidDoctor } from '../environment/androidDoctor.js';
import { getBrowserMirrorStatus, startBrowserMirror, stopBrowserMirror } from '../mirror/browserMirror.js';
import { detectProject, findApks, type DetectedProject } from '../project/gradle.js';
import { scaffoldComposeApp, type ScaffoldComposeAppInput } from '../project/scaffold.js';
import {
  createSessionDefaultsStore,
  validateSessionDefaults,
  type SessionDefaults
} from '../session/defaults.js';
import {
  prepareArtifactFile,
  promoteArtifact,
  removeArtifactBestEffort,
  temporarySibling,
  writeTextArtifact
} from '../shared/artifact.js';
import { runCommand } from '../shared/command.js';
import { fail, ok, type Failure } from '../shared/result.js';

export type JsonTextContent = { content: [{ type: 'text'; text: string }] };

const LOGCAT_START_STABLE_MS = 1_000;
const LOGCAT_STOP_TIMEOUT_MS = 2_000;

type SpawnLogcatProcess = (
  file: string,
  args: string[],
  options: SpawnOptionsWithoutStdio
) => ChildProcessWithoutNullStreams;

interface LogcatCloseResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  error?: string;
}

interface LogcatSession {
  child: ChildProcessWithoutNullStreams;
  stream: WriteStream;
  closed: Promise<LogcatCloseResult>;
}

const logcatSessions = new Map<string, LogcatSession>();
const sessionDefaults = createSessionDefaultsStore();

interface ProjectInput {
  cwd: string;
}

interface ModuleInput extends ProjectInput {
  module?: string;
}

interface UiElementInput {
  hierarchyPath: string;
  text?: string;
  resourceId?: string;
  className?: string;
  contentDescription?: string;
}

export function jsonText(payload: unknown): JsonTextContent {
  return {
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2)
      }
    ]
  };
}

export async function handleAndroidDoctor(input: { sdkRoot?: string }): Promise<JsonTextContent> {
  return jsonText(await runAndroidDoctor(input));
}

export async function handleScaffoldComposeApp(input: ScaffoldComposeAppInput): Promise<JsonTextContent> {
  return jsonText(await scaffoldComposeApp(input));
}

export function gradleTaskForModule(module: string | undefined, task: string): string {
  const normalizedModule = module?.trim();

  if (!normalizedModule || normalizedModule === ':') {
    return task;
  }

  const projectPath = normalizedModule
    .split(/[:/\\]+/)
    .filter((part) => part.length > 0)
    .join(':');

  return projectPath ? `:${projectPath}:${task}` : task;
}

async function createExclusiveOutputStream(command: string, outputPath: string): Promise<WriteStream | Failure> {
  const output = prepareArtifactFile(command, outputPath);
  if (!output.ok) {
    return output;
  }

  const stream = createWriteStream(outputPath, { flags: 'wx' });

  try {
    await once(stream, 'open');
    return stream;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stream.destroy();
    return fail('COMMAND_FAILED', command, null, '', message);
  }
}

function createLogcatSession(
  sessionId: string,
  child: ChildProcessWithoutNullStreams,
  stream: WriteStream
): LogcatSession {
  let settled = false;
  let errorMessage: string | undefined;

  const closed = new Promise<LogcatCloseResult>((resolve) => {
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
      if (settled) {
        return;
      }

      settled = true;
      child.off('error', onError);
      child.off('close', onClose);
      logcatSessions.delete(sessionId);

      if (stream.destroyed) {
        resolve({ exitCode, signal, error: errorMessage });
        return;
      }

      stream.end(() => resolve({ exitCode, signal, error: errorMessage }));
    };

    const onError = (error: Error): void => {
      errorMessage = error.message;
      finish(null, null);
    };

    const onClose = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
      finish(exitCode, signal);
    };

    child.once('error', onError);
    child.once('close', onClose);
  });

  return { child, stream, closed };
}

async function waitForLogcatStart(
  child: ChildProcessWithoutNullStreams,
  closed: Promise<LogcatCloseResult>
): Promise<Failure | null> {
  return new Promise((resolve) => {
    let settled = false;
    let stableTimer: NodeJS.Timeout | undefined;

    const finish = (failure: Failure | null): void => {
      if (settled) {
        return;
      }

      settled = true;
      if (stableTimer) {
        clearTimeout(stableTimer);
      }
      child.off('spawn', onSpawn);
      resolve(failure);
    };

    const onSpawn = (): void => {
      stableTimer = setTimeout(() => finish(null), LOGCAT_START_STABLE_MS);
    };

    child.once('spawn', onSpawn);
    void closed.then((result) => {
      const detail = result.error
        ? result.error
        : `adb logcat exited before the session became stable with exitCode=${result.exitCode ?? 'null'} signal=${result.signal ?? 'null'}`;
      finish(fail('COMMAND_FAILED', 'start logcat', result.exitCode, '', detail));
    });
  });
}

async function waitForLogcatClose(session: LogcatSession): Promise<LogcatCloseResult | null> {
  return await Promise.race([session.closed, delay(LOGCAT_STOP_TIMEOUT_MS).then(() => null)]);
}

function detectProjectForHandler(cwd: string, command: string): DetectedProject | Failure {
  try {
    return detectProject(cwd);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return fail('GRADLE_NOT_FOUND', command, null, '', message, [
      `Check that cwd exists and points inside an Android Gradle project: ${cwd}`,
      'Run detect_project from the repository root or an Android module directory.'
    ]);
  }
}

function remoteArtifactPath(prefix: string, extension: string): string {
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `/sdcard/${prefix}-${suffix}.${extension}`;
}

async function removeRemoteArtifact(deviceId: string, remotePath: string): Promise<void> {
  await adb(['-s', deviceId, 'shell', 'rm', '-f', remotePath], { timeoutMs: 15_000 });
}

export function buildDeviceInfoArgs(deviceId: string): string[] {
  return ['-s', deviceId, 'shell', 'getprop'];
}

export function buildPackageActionArgs(deviceId: string, action: 'clear' | 'uninstall', packageName: string): string[] {
  if (action === 'clear') {
    return ['-s', deviceId, 'shell', 'pm', 'clear', packageName];
  }

  return ['-s', deviceId, 'uninstall', packageName];
}

export function buildLaunchAppArgs(deviceId: string, packageName: string, activity?: string): string[] {
  if (activity) {
    const component = activity.includes('/') ? activity : `${packageName}/${activity}`;
    return ['-s', deviceId, 'shell', 'am', 'start', '-W', '-n', component];
  }

  return [
    '-s',
    deviceId,
    'shell',
    'monkey',
    '--pct-syskeys',
    '0',
    '-p',
    packageName,
    '-c',
    'android.intent.category.LAUNCHER',
    '1'
  ];
}

export function buildLogcatCaptureArgs(deviceId: string, lines: number): string[] {
  const boundedLines = Math.min(Math.max(Math.trunc(lines), 1), 5_000);
  return ['-s', deviceId, 'logcat', '-d', '-t', String(boundedLines)];
}

export function buildLogcatStreamArgs(deviceId: string): string[] {
  return ['-s', deviceId, 'logcat'];
}

export async function handleDetectProject(input: ProjectInput): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'detect project');

  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }

  return jsonText(ok({ project }));
}

export async function handleListGradleTasks(input: ProjectInput): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'list gradle tasks');
  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }

  return jsonText(
    await runCommand(project.gradleExecutable, ['tasks', '--all'], {
      cwd: project.gradleRoot,
      timeoutMs: 120_000,
      classificationOnFailure: 'GRADLE_BUILD_FAILED'
    })
  );
}

export async function handleGetAppModules(input: ProjectInput): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'get app modules');
  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }

  return jsonText(ok({ appModules: project.appModules }));
}

export async function handleRunGradle(input: ProjectInput & { args: string[] }): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'run gradle');
  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }

  return jsonText(
    await runCommand(project.gradleExecutable, input.args, {
      cwd: project.gradleRoot,
      timeoutMs: 180_000,
      classificationOnFailure: 'GRADLE_BUILD_FAILED'
    })
  );
}

export async function handleAssembleDebug(input: ModuleInput): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'assembleDebug');
  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }
  const module = input.module ?? project.appModules[0]?.name;

  if (!module) {
    return jsonText(
      fail('GRADLE_BUILD_FAILED', 'assembleDebug', null, '', 'No Android app module detected', [
        'Pass an explicit module name such as app.',
        'Check whether the project applies com.android.application.'
      ])
    );
  }

  return jsonText(
    await runCommand(project.gradleExecutable, [gradleTaskForModule(module, 'assembleDebug')], {
      cwd: project.gradleRoot,
      timeoutMs: 240_000,
      classificationOnFailure: 'GRADLE_BUILD_FAILED'
    })
  );
}

export async function handleFindApk(input: ModuleInput & { variant?: string }): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'find apk');
  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }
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

export async function handleListDevices(): Promise<JsonTextContent> {
  const result = await listDevices();

  if (!result.ok) {
    return jsonText(result);
  }

  return jsonText(ok({ devices: parseAdbDevices(result.stdout) }));
}

export async function handleListAvds(): Promise<JsonTextContent> {
  return jsonText(await listAvds());
}

export function resolveEmulatorStatusAvdName(
  explicitAvdName: string | undefined,
  storedDefaults: SessionDefaults | null
): string | undefined {
  return explicitAvdName ?? storedDefaults?.avdName;
}

export function emulatorStatusInput(
  explicitAvdName: string | undefined,
  storedDefaults: SessionDefaults | null
): { avdName?: string } {
  const avdName = resolveEmulatorStatusAvdName(explicitAvdName, storedDefaults);
  return avdName === undefined ? {} : { avdName };
}

export async function handleEnsureEmulator(input: {
  avdName: string;
  headless?: boolean;
  coldBoot?: boolean;
  timeoutMs?: number;
}): Promise<JsonTextContent> {
  return jsonText(await ensureEmulator(input));
}

export async function handleGetEmulatorStatus(input: { avdName?: string }): Promise<JsonTextContent> {
  return jsonText(await getEmulatorStatus(emulatorStatusInput(input.avdName, sessionDefaults.get())));
}

export async function handleStopEmulator(input: { avdName: string }): Promise<JsonTextContent> {
  return jsonText(await stopEmulator(input));
}

export async function handleWipeEmulator(input: {
  avdName: string;
  confirmation: string;
  headless?: boolean;
  timeoutMs?: number;
}): Promise<JsonTextContent> {
  return jsonText(await wipeEmulator(input));
}

async function listSessionDevices(): Promise<AdbDevice[]> {
  const result = await listDevices();
  return result.ok ? parseAdbDevices(result.stdout) : [];
}

export async function handleSetSessionDefaults(input: Partial<SessionDefaults>): Promise<JsonTextContent> {
  const result = await validateSessionDefaults(input, {
    detectProject,
    listDevices: listSessionDevices,
    listAvds
  });

  if (result.ok) {
    sessionDefaults.replace(result.defaults);
  }

  return jsonText(result);
}

export async function handleGetSessionDefaults(): Promise<JsonTextContent> {
  return jsonText(ok({ defaults: sessionDefaults.get() }));
}

export async function handleClearSessionDefaults(): Promise<JsonTextContent> {
  return jsonText(ok({ defaults: sessionDefaults.clear() }));
}

export async function handleGetDeviceInfo(input: { deviceId: string }): Promise<JsonTextContent> {
  const result = await adb(buildDeviceInfoArgs(input.deviceId), { timeoutMs: 30_000 });

  if (!result.ok) {
    return jsonText(result);
  }

  const properties = Object.fromEntries(
    result.stdout
      .split(/\r?\n/)
      .map((line) => line.match(/^\[([^\]]+)\]: \[(.*)\]$/))
      .filter((match): match is RegExpMatchArray => Boolean(match))
      .map((match) => [match[1], match[2]])
  );

  return jsonText(ok({ deviceId: input.deviceId, properties }));
}

export async function handleInstallApk(input: { deviceId: string; apkPath: string }): Promise<JsonTextContent> {
  return jsonText(
    await adb(['-s', input.deviceId, 'install', '-r', input.apkPath], {
      timeoutMs: 120_000,
      classificationOnFailure: 'ADB_INSTALL_FAILED'
    })
  );
}

export async function handleLaunchApp(input: {
  deviceId: string;
  packageName: string;
  activity?: string;
}): Promise<JsonTextContent> {
  return jsonText(
    await adb(buildLaunchAppArgs(input.deviceId, input.packageName, input.activity), {
      timeoutMs: 30_000,
      classificationOnFailure: 'APP_LAUNCH_FAILED'
    })
  );
}

export async function handleClearAppData(input: { deviceId: string; packageName: string }): Promise<JsonTextContent> {
  return jsonText(await adb(buildPackageActionArgs(input.deviceId, 'clear', input.packageName), { timeoutMs: 30_000 }));
}

export async function handleUninstallApp(input: { deviceId: string; packageName: string }): Promise<JsonTextContent> {
  return jsonText(
    await adb(buildPackageActionArgs(input.deviceId, 'uninstall', input.packageName), { timeoutMs: 60_000 })
  );
}

export async function handleCaptureLogcat(input: {
  deviceId: string;
  packageName?: string;
  lines?: number;
}): Promise<JsonTextContent> {
  const result = await adb(buildLogcatCaptureArgs(input.deviceId, input.lines ?? 400), {
    timeoutMs: 30_000,
    classificationOnFailure: 'LOGCAT_CAPTURE_FAILED'
  });

  if (!result.ok) {
    return jsonText(result);
  }

  const logcat = input.packageName
    ? result.stdout
        .split(/\r?\n/)
        .filter((line) => line.includes(input.packageName ?? '') || line.includes('AndroidRuntime'))
        .join('\n')
    : result.stdout;

  return jsonText(ok({ logcat, summary: summarizeCrashLogs(logcat) }));
}

interface LogcatStartInput {
  sessionId: string;
  deviceId: string;
  outputPath: string;
}

export interface LogcatStartTestHooks {
  beforeOpenStream?: (outputPath: string) => void;
}

export async function startLogcatSession(
  input: LogcatStartInput,
  spawnProcess: SpawnLogcatProcess = spawn,
  hooks: LogcatStartTestHooks = {}
): Promise<JsonTextContent> {
  if (logcatSessions.has(input.sessionId)) {
    return jsonText(
      fail('COMMAND_FAILED', 'start logcat', null, '', `Session ${input.sessionId} already exists`, [
        'Stop the existing session before starting another session with the same id.'
      ])
    );
  }

  hooks.beforeOpenStream?.(input.outputPath);

  const stream = await createExclusiveOutputStream('start logcat', input.outputPath);
  if ('ok' in stream) {
    return jsonText(stream);
  }

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawnProcess(resolveAdbExecutable(), buildLogcatStreamArgs(input.deviceId), {
      shell: false,
      windowsHide: true
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stream.destroy();
    removeArtifactBestEffort(input.outputPath);
    return jsonText(fail('COMMAND_FAILED', 'start logcat', null, '', message));
  }

  const session = createLogcatSession(input.sessionId, child, stream);
  logcatSessions.set(input.sessionId, session);
  child.stdout.pipe(stream, { end: false });
  child.stderr.pipe(stream, { end: false });

  const startFailure = await waitForLogcatStart(child, session.closed);
  if (startFailure) {
    await session.closed;
    removeArtifactBestEffort(input.outputPath);
    return jsonText(startFailure);
  }

  return jsonText(ok({ sessionId: input.sessionId, pid: child.pid ?? null, outputPath: input.outputPath }));
}

export async function handleStartLogcat(input: LogcatStartInput): Promise<JsonTextContent> {
  return await startLogcatSession(input);
}

export async function handleStopLogcat(input: { sessionId: string }): Promise<JsonTextContent> {
  const session = logcatSessions.get(input.sessionId);
  if (!session) {
    return jsonText(fail('COMMAND_FAILED', 'stop logcat', null, '', `Session ${input.sessionId} does not exist`));
  }

  const killIssued = session.child.kill('SIGTERM');
  if (!killIssued && session.child.exitCode === null && session.child.signalCode === null) {
    return jsonText(
      fail('COMMAND_FAILED', 'stop logcat', null, '', `Unable to signal session ${input.sessionId}`, [
        'Retry stop_logcat with the same session id.',
        'If the process is still running, stop the adb logcat process manually.'
      ])
    );
  }

  const closeResult = await waitForLogcatClose(session);
  if (!closeResult) {
    return jsonText(
      fail('COMMAND_TIMEOUT', 'stop logcat', null, '', `Session ${input.sessionId} did not stop within ${LOGCAT_STOP_TIMEOUT_MS}ms`, [
        'Retry stop_logcat with the same session id.',
        'Inspect the adb process if the session remains active.'
      ])
    );
  }

  return jsonText(
    ok({
      sessionId: input.sessionId,
      stopped: true,
      exitCode: closeResult.exitCode,
      signal: closeResult.signal
    })
  );
}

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

export async function handleScreenshot(input: { deviceId: string; outputPath: string }): Promise<JsonTextContent> {
  const output = prepareArtifactFile('screenshot', input.outputPath);
  if (!output.ok) {
    return jsonText(output);
  }

  const remotePath = remoteArtifactPath('androidbuildmcp-screenshot', 'png');
  const capture = await adb(['-s', input.deviceId, 'shell', 'screencap', '-p', remotePath], { timeoutMs: 30_000 });
  if (!capture.ok) {
    return jsonText(capture);
  }

  try {
    const tempPath = temporarySibling(input.outputPath);
    const pull = await adb(['-s', input.deviceId, 'pull', remotePath, tempPath], { timeoutMs: 30_000 });
    if (!pull.ok) {
      removeArtifactBestEffort(tempPath);
      return jsonText(pull);
    }

    return jsonText(promoteArtifact('screenshot', tempPath, input.outputPath));
  } finally {
    await removeRemoteArtifact(input.deviceId, remotePath);
  }
}

export async function handleDumpUiHierarchy(input: { deviceId: string; outputPath: string }): Promise<JsonTextContent> {
  const output = prepareArtifactFile('dump ui hierarchy', input.outputPath);
  if (!output.ok) {
    return jsonText(output);
  }

  const remotePath = remoteArtifactPath('androidbuildmcp-window-dump', 'xml');
  const dump = await adb(['-s', input.deviceId, 'shell', 'uiautomator', 'dump', remotePath], {
    timeoutMs: 30_000,
    classificationOnFailure: 'UI_HIERARCHY_UNAVAILABLE'
  });
  if (!dump.ok) {
    return jsonText(dump);
  }

  try {
    const cat = await adb(['-s', input.deviceId, 'shell', 'cat', remotePath], {
      timeoutMs: 30_000,
      classificationOnFailure: 'UI_HIERARCHY_UNAVAILABLE'
    });
    if (!cat.ok) {
      return jsonText(cat);
    }

    let nodes: number;
    try {
      nodes = parseUiHierarchy(cat.stdout).length;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return jsonText(
        fail('UI_HIERARCHY_UNAVAILABLE', 'dump ui hierarchy', null, '', message, [
          'Capture a fresh UI hierarchy.',
          'Verify uiautomator dump returned valid UIAutomator XML.'
        ])
      );
    }

    const write = writeTextArtifact('dump ui hierarchy', input.outputPath, cat.stdout);
    if (!write.ok) {
      return jsonText(write);
    }

    return jsonText(ok({ path: input.outputPath, nodes }));
  } finally {
    await removeRemoteArtifact(input.deviceId, remotePath);
  }
}

function loadUiHierarchy(input: UiElementInput, command: string) {
  try {
    const nodes = parseUiHierarchy(readFileSync(input.hierarchyPath, 'utf8'));

    if (nodes.length === 0) {
      return fail(
        'UI_HIERARCHY_UNAVAILABLE',
        command,
        null,
        '',
        `No UIAutomator nodes found in ${input.hierarchyPath}`,
        [
          'Capture a fresh UI hierarchy.',
          'Verify the hierarchy artifact contains UIAutomator XML with a hierarchy root and node entries.'
        ]
      );
    }

    return ok({ nodes });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    return fail('UI_HIERARCHY_UNAVAILABLE', command, null, '', message, [
      'Capture a fresh UI hierarchy.',
      'Verify the hierarchy artifact path exists and contains valid UIAutomator XML.'
    ]);
  }
}

export async function handleFindUiElement(input: UiElementInput): Promise<JsonTextContent> {
  const hierarchy = loadUiHierarchy(input, 'find ui element');
  if (!hierarchy.ok) {
    return jsonText(hierarchy);
  }

  const element = findParsedUiElement(hierarchy.nodes, input);

  if (!element) {
    return jsonText(
      fail('UI_ELEMENT_NOT_FOUND', 'find ui element', null, '', `No matching element in ${input.hierarchyPath}`, [
        'Capture a fresh screenshot and hierarchy.',
        'For Compose UI, verify that text, contentDescription, or testTagsAsResourceId exposes a stable handle.'
      ])
    );
  }

  return jsonText(ok({ element, center: centerOf(element.bounds) }));
}

export async function handleTap(input: { deviceId: string; x: number; y: number }): Promise<JsonTextContent> {
  return jsonText(
    await adb(['-s', input.deviceId, 'shell', 'input', 'tap', String(input.x), String(input.y)], { timeoutMs: 15_000 })
  );
}

export async function handleTapElement(input: UiElementInput & { deviceId: string }): Promise<JsonTextContent> {
  const hierarchy = loadUiHierarchy(input, 'tap element');
  if (!hierarchy.ok) {
    return jsonText(hierarchy);
  }

  const element = findParsedUiElement(hierarchy.nodes, input);

  if (!element) {
    return jsonText(fail('UI_ELEMENT_NOT_FOUND', 'tap element', null, '', 'Element was not found'));
  }

  const center = centerOf(element.bounds);

  return await handleTap({ deviceId: input.deviceId, x: center.x, y: center.y });
}

export async function handleTypeText(input: { deviceId: string; text: string }): Promise<JsonTextContent> {
  const escaped = input.text.replace(/ /g, '%s');

  return jsonText(await adb(['-s', input.deviceId, 'shell', 'input', 'text', escaped], { timeoutMs: 15_000 }));
}

export async function handleSwipe(input: {
  deviceId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  durationMs?: number;
}): Promise<JsonTextContent> {
  return jsonText(
    await adb(
      [
        '-s',
        input.deviceId,
        'shell',
        'input',
        'swipe',
        String(input.x1),
        String(input.y1),
        String(input.x2),
        String(input.y2),
        String(input.durationMs ?? 300)
      ],
      { timeoutMs: 15_000 }
    )
  );
}

export async function handlePressKey(input: { deviceId: string; keyCode: string }): Promise<JsonTextContent> {
  return jsonText(await adb(['-s', input.deviceId, 'shell', 'input', 'keyevent', input.keyCode], { timeoutMs: 15_000 }));
}
