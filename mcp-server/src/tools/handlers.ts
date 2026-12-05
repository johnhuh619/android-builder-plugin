import { readFileSync } from 'node:fs';
import { adb, gradleSdkEnv, listDevices, parseAdbDevices } from '../android/adb.js';
import { buildLaunchAppArgs } from '../android/launch.js';
import { listAvds } from '../android/avd.js';
import { ensureEmulator, stopEmulator } from '../android/emulator.js';
import { summarizeCrashLogs } from '../android/logcat.js';
import { centerOf, findUiElement as findParsedUiElement, parseUiHierarchy } from '../android/ui.js';
import { waitForUi, type WaitForUiState } from '../android/waitForUi.js';
import { runAndroidDoctor } from '../environment/androidDoctor.js';
import { getBrowserMirrorStatus, startBrowserMirror, stopBrowserMirror } from '../mirror/browserMirror.js';
import { buildInstallLaunch, type BuildInstallLaunchInput } from '../project/buildInstallLaunch.js';
import { detectProject, findApks, gradleTaskForModule, type DetectedProject } from '../project/gradle.js';
import { scaffoldComposeApp, type ScaffoldComposeAppInput } from '../project/scaffold.js';
import {
  prepareArtifactFile,
  promoteArtifact,
  removeArtifactBestEffort,
  temporarySibling,
  writeTextArtifact
} from '../shared/artifact.js';
import { runCommand } from '../shared/command.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

export { buildLaunchAppArgs } from '../android/launch.js';
export { gradleTaskForModule } from '../project/gradle.js';

export type JsonTextContent = { content: [{ type: 'text'; text: string }] };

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

export function buildPackageActionArgs(deviceId: string, action: 'clear' | 'uninstall', packageName: string): string[] {
  if (action === 'clear') {
    return ['-s', deviceId, 'shell', 'pm', 'clear', packageName];
  }

  return ['-s', deviceId, 'uninstall', packageName];
}


export function buildLogcatCaptureArgs(deviceId: string, lines: number): string[] {
  const boundedLines = Math.min(Math.max(Math.trunc(lines), 1), 5_000);
  return ['-s', deviceId, 'logcat', '-d', '-t', String(boundedLines)];
}

export async function handleDetectProject(input: ProjectInput): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'detect project');

  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }

  return jsonText(ok({ project }));
}

export async function handleRunGradle(input: ProjectInput & { args: string[] }): Promise<JsonTextContent> {
  const project = detectProjectForHandler(input.cwd, 'run gradle');
  if (!('gradleRoot' in project)) {
    return jsonText(project);
  }

  return jsonText(
    await runCommand(project.gradleExecutable, input.args, {
      cwd: project.gradleRoot,
      env: gradleSdkEnv(),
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
      env: gradleSdkEnv(),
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

export async function handleEnsureEmulator(input: {
  avdName: string;
  headless?: boolean;
  coldBoot?: boolean;
  timeoutMs?: number;
}): Promise<JsonTextContent> {
  return jsonText(await ensureEmulator(input));
}

export async function handleStopEmulator(input: { avdName: string }): Promise<JsonTextContent> {
  return jsonText(await stopEmulator(input));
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

async function readUiHierarchyXml(deviceId: string): Promise<Success<{ xml: string }> | Failure> {
  const remotePath = remoteArtifactPath('androidbuildmcp-window-dump', 'xml');
  const dump = await adb(['-s', deviceId, 'shell', 'uiautomator', 'dump', remotePath], {
    timeoutMs: 30_000,
    classificationOnFailure: 'UI_HIERARCHY_UNAVAILABLE'
  });
  if (!dump.ok) {
    return dump;
  }

  try {
    const cat = await adb(['-s', deviceId, 'shell', 'cat', remotePath], {
      timeoutMs: 30_000,
      classificationOnFailure: 'UI_HIERARCHY_UNAVAILABLE'
    });
    return cat.ok ? ok({ xml: cat.stdout }) : cat;
  } finally {
    await removeRemoteArtifact(deviceId, remotePath);
  }
}

export async function handleDumpUiHierarchy(input: { deviceId: string; outputPath: string }): Promise<JsonTextContent> {
  const output = prepareArtifactFile('dump ui hierarchy', input.outputPath);
  if (!output.ok) {
    return jsonText(output);
  }

  const read = await readUiHierarchyXml(input.deviceId);
  if (!read.ok) {
    return jsonText(read);
  }

  let nodes: number;
  try {
    nodes = parseUiHierarchy(read.xml).length;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return jsonText(
      fail('UI_HIERARCHY_UNAVAILABLE', 'dump ui hierarchy', null, '', message, [
        'Capture a fresh UI hierarchy.',
        'Verify uiautomator dump returned valid UIAutomator XML.'
      ])
    );
  }

  const write = writeTextArtifact('dump ui hierarchy', input.outputPath, read.xml);
  if (!write.ok) {
    return jsonText(write);
  }

  return jsonText(ok({ path: input.outputPath, nodes }));
}

export async function handleWaitForUi(input: {
  deviceId: string;
  state?: WaitForUiState;
  timeoutMs?: number;
  pollIntervalMs?: number;
  outputPath?: string;
  text?: string;
  resourceId?: string;
  className?: string;
  contentDescription?: string;
}): Promise<JsonTextContent> {
  if (input.outputPath !== undefined) {
    const output = prepareArtifactFile('wait for ui', input.outputPath);
    if (!output.ok) {
      return jsonText(output);
    }
  }

  const result = await waitForUi(input, {
    readHierarchy: () => readUiHierarchyXml(input.deviceId),
    now: () => Date.now(),
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
  });
  if (!result.ok) {
    return jsonText(result);
  }

  const { xml, ...summary } = result;
  if (input.outputPath !== undefined) {
    const write = writeTextArtifact('wait for ui', input.outputPath, xml);
    if (!write.ok) {
      return jsonText(write);
    }
    return jsonText({ ...summary, hierarchyPath: input.outputPath });
  }
  return jsonText(summary);
}

export const RECORD_SCREEN_DEFAULT_SECONDS = 10;
export const RECORD_SCREEN_MAX_SECONDS = 180;

export function buildScreenrecordArgs(deviceId: string, remotePath: string, durationSec: number): string[] {
  return ['-s', deviceId, 'shell', 'screenrecord', '--time-limit', String(durationSec), remotePath];
}

export async function handleRecordScreen(input: {
  deviceId: string;
  outputPath: string;
  durationSec?: number;
}): Promise<JsonTextContent> {
  const output = prepareArtifactFile('record screen', input.outputPath);
  if (!output.ok) {
    return jsonText(output);
  }

  const durationSec = Math.min(
    Math.max(Math.trunc(input.durationSec ?? RECORD_SCREEN_DEFAULT_SECONDS), 1),
    RECORD_SCREEN_MAX_SECONDS
  );
  const remotePath = remoteArtifactPath('androidbuildmcp-screenrecord', 'mp4');
  try {
    const record = await adb(buildScreenrecordArgs(input.deviceId, remotePath, durationSec), {
      timeoutMs: (durationSec + 30) * 1_000
    });
    if (!record.ok) {
      return jsonText(record);
    }

    const tempPath = temporarySibling(input.outputPath);
    const pull = await adb(['-s', input.deviceId, 'pull', remotePath, tempPath], { timeoutMs: 60_000 });
    if (!pull.ok) {
      removeArtifactBestEffort(tempPath);
      return jsonText(pull);
    }

    const promoted = promoteArtifact('record screen', tempPath, input.outputPath);
    return jsonText(promoted.ok ? { ...promoted, durationSec } : promoted);
  } finally {
    await removeRemoteArtifact(input.deviceId, remotePath);
  }
}

export async function handleBuildInstallLaunch(input: BuildInstallLaunchInput): Promise<JsonTextContent> {
  return jsonText(
    await buildInstallLaunch(input, {
      detectProject,
      runGradle: (project, args) =>
        runCommand(project.gradleExecutable, args, {
          cwd: project.gradleRoot,
          env: gradleSdkEnv(),
          timeoutMs: 240_000,
          classificationOnFailure: 'GRADLE_BUILD_FAILED'
        }),
      findApks,
      adb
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

export const LONG_PRESS_DEFAULT_MS = 800;

export function buildLongPressArgs(deviceId: string, x: number, y: number, durationMs: number): string[] {
  const point = [String(x), String(y)];
  return ['-s', deviceId, 'shell', 'input', 'swipe', ...point, ...point, String(durationMs)];
}

export async function handleLongPress(
  input: Partial<UiElementInput> & { deviceId: string; x?: number; y?: number; durationMs?: number }
): Promise<JsonTextContent> {
  let point: { x: number; y: number };
  if (input.hierarchyPath !== undefined) {
    const query: UiElementInput = { ...input, hierarchyPath: input.hierarchyPath };
    const hierarchy = loadUiHierarchy(query, 'long press');
    if (!hierarchy.ok) {
      return jsonText(hierarchy);
    }
    const element = findParsedUiElement(hierarchy.nodes, query);
    if (!element) {
      return jsonText(fail('UI_ELEMENT_NOT_FOUND', 'long press', null, '', 'Element was not found'));
    }
    point = centerOf(element.bounds);
  } else if (input.x !== undefined && input.y !== undefined) {
    point = { x: input.x, y: input.y };
  } else {
    return jsonText(
      fail('COMMAND_FAILED', 'long press', null, '', 'Pass x and y, or hierarchyPath with an element selector.')
    );
  }

  const durationMs = Math.min(Math.max(Math.trunc(input.durationMs ?? LONG_PRESS_DEFAULT_MS), 100), 10_000);
  return jsonText(
    await adb(buildLongPressArgs(input.deviceId, point.x, point.y, durationMs), { timeoutMs: 15_000 + durationMs })
  );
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
