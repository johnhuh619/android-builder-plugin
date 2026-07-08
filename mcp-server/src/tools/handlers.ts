import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { adb, listDevices, parseAdbDevices } from '../android/adb.js';
import { summarizeCrashLogs } from '../android/logcat.js';
import { centerOf, findUiElement as findParsedUiElement, parseUiHierarchy } from '../android/ui.js';
import { detectProject, findApks } from '../project/gradle.js';
import { runCommand } from '../shared/command.js';
import { fail, ok } from '../shared/result.js';

type JsonTextContent = { content: [{ type: 'text'; text: string }] };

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

export async function handleDetectProject(input: ProjectInput): Promise<JsonTextContent> {
  return jsonText(ok({ project: detectProject(input.cwd) }));
}

export async function handleListGradleTasks(input: ProjectInput): Promise<JsonTextContent> {
  const project = detectProject(input.cwd);

  return jsonText(
    await runCommand(project.gradleExecutable, ['tasks', '--all'], {
      cwd: project.gradleRoot,
      timeoutMs: 120_000,
      classificationOnFailure: 'GRADLE_BUILD_FAILED'
    })
  );
}

export async function handleGetAppModules(input: ProjectInput): Promise<JsonTextContent> {
  const project = detectProject(input.cwd);

  return jsonText(ok({ appModules: project.appModules }));
}

export async function handleRunGradle(input: ProjectInput & { args: string[] }): Promise<JsonTextContent> {
  const project = detectProject(input.cwd);

  return jsonText(
    await runCommand(project.gradleExecutable, input.args, {
      cwd: project.gradleRoot,
      timeoutMs: 180_000,
      classificationOnFailure: 'GRADLE_BUILD_FAILED'
    })
  );
}

export async function handleAssembleDebug(input: ModuleInput): Promise<JsonTextContent> {
  const project = detectProject(input.cwd);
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

export async function handleListDevices(): Promise<JsonTextContent> {
  const result = await listDevices();

  if (!result.ok) {
    return jsonText(result);
  }

  return jsonText(ok({ devices: parseAdbDevices(result.stdout) }));
}

export async function handleGetDeviceInfo(input: { deviceId: string }): Promise<JsonTextContent> {
  const result = await adb(['-s', input.deviceId, 'shell', 'getprop'], { timeoutMs: 30_000 });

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
  const args = input.activity
    ? ['-s', input.deviceId, 'shell', 'am', 'start', '-n', `${input.packageName}/${input.activity}`]
    : ['-s', input.deviceId, 'shell', 'monkey', '-p', input.packageName, '-c', 'android.intent.category.LAUNCHER', '1'];

  return jsonText(await adb(args, { timeoutMs: 30_000, classificationOnFailure: 'APP_LAUNCH_FAILED' }));
}

export async function handleCaptureLogcat(input: {
  deviceId: string;
  packageName?: string;
  lines?: number;
}): Promise<JsonTextContent> {
  const lineCount = String(input.lines ?? 400);
  const result = await adb(['-s', input.deviceId, 'logcat', '-d', '-t', lineCount], {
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
  mkdirSync(dirname(input.outputPath), { recursive: true });

  const remotePath = '/sdcard/androidbuildmcp-screenshot.png';
  const capture = await adb(['-s', input.deviceId, 'shell', 'screencap', '-p', remotePath], { timeoutMs: 30_000 });
  if (!capture.ok) {
    return jsonText(capture);
  }

  const pull = await adb(['-s', input.deviceId, 'pull', remotePath, input.outputPath], { timeoutMs: 30_000 });
  if (!pull.ok) {
    return jsonText(pull);
  }

  return jsonText(ok({ path: input.outputPath }));
}

export async function handleDumpUiHierarchy(input: { deviceId: string; outputPath: string }): Promise<JsonTextContent> {
  mkdirSync(dirname(input.outputPath), { recursive: true });

  const remotePath = '/sdcard/window_dump.xml';
  const dump = await adb(['-s', input.deviceId, 'shell', 'uiautomator', 'dump', remotePath], {
    timeoutMs: 30_000,
    classificationOnFailure: 'UI_HIERARCHY_UNAVAILABLE'
  });
  if (!dump.ok) {
    return jsonText(dump);
  }

  const cat = await adb(['-s', input.deviceId, 'shell', 'cat', remotePath], {
    timeoutMs: 30_000,
    classificationOnFailure: 'UI_HIERARCHY_UNAVAILABLE'
  });
  if (!cat.ok) {
    return jsonText(cat);
  }

  writeFileSync(input.outputPath, cat.stdout, 'utf8');

  return jsonText(ok({ path: input.outputPath, nodes: parseUiHierarchy(cat.stdout).length }));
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
