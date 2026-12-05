#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  gradleTaskForModule,
  handleAndroidDoctor,
  handleAssembleDebug,
  handleBuildInstallLaunch,
  handleCaptureLogcat,
  handleClearAppData,
  handleDetectProject,
  handleDumpUiHierarchy,
  handleEnsureEmulator,
  handleFindApk,
  handleFindUiElement,
  handleGetBrowserMirrorStatus,
  handleInstallApk,
  handleLaunchApp,
  handleListAvds,
  handleListDevices,
  handleLongPress,
  handlePressKey,
  handleRecordScreen,
  handleRunGradle,
  handleScaffoldComposeApp,
  handleScreenshot,
  handleStartBrowserMirror,
  handleStopBrowserMirror,
  handleStopEmulator,
  handleSwipe,
  handleTap,
  handleTapElement,
  handleTypeText,
  handleUninstallApp,
  handleWaitForUi
} from './tools/handlers.js';

const selectorSchema = {
  text: z.string().optional(),
  resourceId: z.string().optional(),
  className: z.string().optional(),
  contentDescription: z.string().optional()
};

const avdNameSchema = z.string().trim().min(1, 'avdName must not be blank');

export function createServer(): McpServer {
  const server = new McpServer({
    name: 'androidbuildmcp',
    version: '0.3.0'
  });

  server.registerTool(
    'android_doctor',
    {
      description: 'Diagnose the local Android toolchain without changing the environment.',
      inputSchema: { sdkRoot: z.string().optional() }
    },
    handleAndroidDoctor
  );

  server.registerTool(
    'scaffold_compose_app',
    {
      description: 'Create a locked native Compose application transactionally in a missing or empty destination.',
      inputSchema: {
        destination: z.string(),
        projectName: z.string(),
        applicationId: z.string(),
        packageName: z.string().optional()
      }
    },
    handleScaffoldComposeApp
  );

  server.registerTool(
    'detect_project',
    {
      description: 'Detect Gradle root, app modules, Gradle executable, and applicationId candidates.',
      inputSchema: { cwd: z.string() }
    },
    handleDetectProject
  );

  server.registerTool(
    'run_gradle',
    {
      description: 'Run an explicit Gradle argument array in the detected Gradle root.',
      inputSchema: { cwd: z.string(), args: z.array(z.string()) }
    },
    handleRunGradle
  );

  server.registerTool(
    'assemble_debug',
    {
      description: 'Build the debug APK for an Android app module.',
      inputSchema: { cwd: z.string(), module: z.string().optional() }
    },
    handleAssembleDebug
  );

  server.registerTool(
    'run_unit_tests',
    {
      description: 'Run unit tests through Gradle.',
      inputSchema: { cwd: z.string(), module: z.string().optional() }
    },
    (input) =>
      handleRunGradle({
        cwd: input.cwd,
        args: [gradleTaskForModule(input.module, 'testDebugUnitTest')]
      })
  );

  server.registerTool(
    'find_apk',
    {
      description: 'Find built APK artifacts for a module and variant.',
      inputSchema: { cwd: z.string(), module: z.string().optional(), variant: z.string().optional() }
    },
    handleFindApk
  );

  server.registerTool(
    'build_install_launch',
    {
      description:
        'Build the debug APK, install it on a device, and launch the app in one call. Fails before touching the device when the module, applicationId, or APK is ambiguous.',
      inputSchema: {
        cwd: z.string(),
        deviceId: z.string(),
        module: z.string().optional(),
        packageName: z.string().optional(),
        activity: z.string().optional()
      }
    },
    handleBuildInstallLaunch
  );

  server.registerTool(
    'list_devices',
    {
      description: 'List connected Android devices through adb devices -l.',
      inputSchema: {}
    },
    handleListDevices
  );

  server.registerTool(
    'list_avds',
    {
      description: 'List Android Virtual Device definitions from the local emulator SDK.',
      inputSchema: {}
    },
    handleListAvds
  );

  server.registerTool(
    'ensure_emulator',
    {
      description: 'Reuse a ready matching emulator or start and own the requested AVD.',
      inputSchema: {
        avdName: avdNameSchema,
        headless: z.boolean().optional(),
        coldBoot: z.boolean().optional(),
        timeoutMs: z.number().int().positive().optional()
      }
    },
    handleEnsureEmulator
  );

  server.registerTool(
    'stop_emulator',
    {
      description: 'Stop only the plugin-owned emulator for the requested AVD.',
      inputSchema: { avdName: avdNameSchema }
    },
    handleStopEmulator
  );

  server.registerTool(
    'install_apk',
    {
      description: 'Install an APK on a specific device.',
      inputSchema: { deviceId: z.string(), apkPath: z.string() }
    },
    handleInstallApk
  );

  server.registerTool(
    'launch_app',
    {
      description: 'Launch an app by package name and optional activity.',
      inputSchema: { deviceId: z.string(), packageName: z.string(), activity: z.string().optional() }
    },
    handleLaunchApp
  );

  server.registerTool(
    'clear_app_data',
    {
      description: 'Explicitly clear app data for a package on a specific device.',
      inputSchema: { deviceId: z.string(), packageName: z.string() }
    },
    handleClearAppData
  );

  server.registerTool(
    'uninstall_app',
    {
      description: 'Explicitly uninstall a package from a specific device.',
      inputSchema: { deviceId: z.string(), packageName: z.string() }
    },
    handleUninstallApp
  );

  server.registerTool(
    'capture_logcat',
    {
      description: 'Capture bounded logcat output and summarize crash lines.',
      inputSchema: { deviceId: z.string(), packageName: z.string().optional(), lines: z.number().int().positive().optional() }
    },
    handleCaptureLogcat
  );

  server.registerTool(
    'start_browser_mirror',
    {
      description:
        'Start a local browser mirror of a device screen (adb screencap frames with click forwarding). Open the returned url in the Codex in-app browser.',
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
      description: 'Return status for a browser mirror session.',
      inputSchema: { sessionId: z.string() }
    },
    handleGetBrowserMirrorStatus
  );

  server.registerTool(
    'stop_browser_mirror',
    {
      description: 'Stop a browser mirror session and its local server.',
      inputSchema: { sessionId: z.string() }
    },
    handleStopBrowserMirror
  );

  server.registerTool(
    'screenshot',
    {
      description: 'Capture a PNG screenshot artifact from a device.',
      inputSchema: { deviceId: z.string(), outputPath: z.string() }
    },
    handleScreenshot
  );

  server.registerTool(
    'record_screen',
    {
      description: 'Record the device screen to an MP4 artifact for a bounded duration (1-180 seconds, default 10). Blocks until recording ends.',
      inputSchema: {
        deviceId: z.string(),
        outputPath: z.string(),
        durationSec: z.number().int().min(1).max(180).optional()
      }
    },
    handleRecordScreen
  );

  server.registerTool(
    'dump_ui_hierarchy',
    {
      description: 'Dump UIAutomator hierarchy XML to an artifact path.',
      inputSchema: { deviceId: z.string(), outputPath: z.string() }
    },
    handleDumpUiHierarchy
  );

  server.registerTool(
    'find_ui_element',
    {
      description: 'Find one UI element in a saved UIAutomator hierarchy XML artifact.',
      inputSchema: {
        hierarchyPath: z.string(),
        text: z.string().optional(),
        resourceId: z.string().optional(),
        className: z.string().optional(),
        contentDescription: z.string().optional()
      }
    },
    handleFindUiElement
  );

  server.registerTool(
    'wait_for_ui',
    {
      description:
        'Poll fresh UI hierarchies until an element matching the selector is visible (default) or gone. Optionally saves the final hierarchy to outputPath for tap_element. Each check reads a fresh hierarchy (about 2-4 s), so a timeout can run over by up to one read.',
      inputSchema: {
        deviceId: z.string(),
        ...selectorSchema,
        state: z.enum(['visible', 'gone']).optional(),
        timeoutMs: z.number().int().positive().max(120_000).optional(),
        pollIntervalMs: z.number().int().min(100).optional(),
        outputPath: z.string().optional()
      }
    },
    handleWaitForUi
  );

  server.registerTool(
    'tap',
    {
      description: 'Tap raw screen coordinates on a device.',
      inputSchema: { deviceId: z.string(), x: z.number().int(), y: z.number().int() }
    },
    handleTap
  );

  server.registerTool(
    'tap_element',
    {
      description: 'Find an element in hierarchy XML and tap its bounds center.',
      inputSchema: {
        deviceId: z.string(),
        hierarchyPath: z.string(),
        text: z.string().optional(),
        resourceId: z.string().optional(),
        className: z.string().optional(),
        contentDescription: z.string().optional()
      }
    },
    handleTapElement
  );

  server.registerTool(
    'long_press',
    {
      description:
        'Long-press raw coordinates, or the center of an element found in a saved hierarchy (hierarchyPath plus selector).',
      inputSchema: {
        deviceId: z.string(),
        x: z.number().int().optional(),
        y: z.number().int().optional(),
        hierarchyPath: z.string().optional(),
        ...selectorSchema,
        durationMs: z.number().int().min(100).max(10_000).optional()
      }
    },
    handleLongPress
  );

  server.registerTool(
    'type_text',
    {
      description: 'Type text through adb input text.',
      inputSchema: { deviceId: z.string(), text: z.string() }
    },
    handleTypeText
  );

  server.registerTool(
    'swipe',
    {
      description: 'Swipe between two raw coordinate points.',
      inputSchema: {
        deviceId: z.string(),
        x1: z.number().int(),
        y1: z.number().int(),
        x2: z.number().int(),
        y2: z.number().int(),
        durationMs: z.number().int().positive().optional()
      }
    },
    handleSwipe
  );

  server.registerTool(
    'press_key',
    {
      description: 'Press an Android key event code.',
      inputSchema: { deviceId: z.string(), keyCode: z.string() }
    },
    handlePressKey
  );

  return server;
}

export async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function normalizeEntrypointPath(path: string, platform: NodeJS.Platform): string {
  const resolvedPath = resolve(path);
  return platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath;
}

export function isCliEntrypoint(
  metaUrl = import.meta.url,
  argv1 = process.argv[1],
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!argv1) {
    return false;
  }

  return normalizeEntrypointPath(fileURLToPath(metaUrl), platform) === normalizeEntrypointPath(argv1, platform);
}

if (isCliEntrypoint()) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
