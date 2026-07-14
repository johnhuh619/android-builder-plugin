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
  handleCaptureLogcat,
  handleClearSessionDefaults,
  handleClearAppData,
  handleDetectProject,
  handleDumpUiHierarchy,
  handleEnsureEmulator,
  handleFindApk,
  handleGetBrowserMirrorStatus,
  handleGetEmulatorStatus,
  handleFindUiElement,
  handleGetAppModules,
  handleGetDeviceInfo,
  handleGetSessionDefaults,
  handleInstallApk,
  handleLaunchApp,
  handleListAvds,
  handleListDevices,
  handleListGradleTasks,
  handlePressKey,
  handleRunGradle,
  handleScaffoldComposeApp,
  handleScreenshot,
  handleSetSessionDefaults,
  handleStartBrowserMirror,
  handleStartLogcat,
  handleStopBrowserMirror,
  handleStopEmulator,
  handleStopLogcat,
  handleSwipe,
  handleTap,
  handleTapElement,
  handleTypeText,
  handleUninstallApp,
  handleWipeEmulator
} from './tools/handlers.js';
import {
  handleApplyPerformanceSetup,
  handleCapturePerfettoTrace,
  handleInspectPerformanceProject,
  handlePlanPerformanceSetup,
  handleRunPerformanceSession,
  handleUpdatePerformanceBaseline
} from './tools/performanceHandlers.js';

const avdNameSchema = z.string().trim().min(1, 'avdName must not be blank');
const nonBlankStringSchema = z.string().trim().min(1, 'value must not be blank');

export function createServer(): McpServer {
  const server = new McpServer({
    name: 'androidbuildmcp',
    version: '0.1.0'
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
    'set_session_defaults',
    {
      description: 'Store validated project, device, AVD, and artifact defaults for this MCP process.',
      inputSchema: {
        cwd: z.string().optional(),
        module: z.string().optional(),
        variant: z.string().optional(),
        applicationId: z.string().optional(),
        deviceId: z.string().optional(),
        avdName: z.string().optional(),
        outputDir: z.string().optional()
      }
    },
    handleSetSessionDefaults
  );

  server.registerTool(
    'get_session_defaults',
    {
      description: 'Return the session defaults for this MCP process.',
      inputSchema: {}
    },
    handleGetSessionDefaults
  );

  server.registerTool(
    'clear_session_defaults',
    {
      description: 'Clear session defaults without changing project or device data.',
      inputSchema: {}
    },
    handleClearSessionDefaults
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
    'list_gradle_tasks',
    {
      description: 'Run Gradle tasks --all for the detected project.',
      inputSchema: { cwd: z.string() }
    },
    handleListGradleTasks
  );

  server.registerTool(
    'get_app_modules',
    {
      description: 'Return detected Android application modules.',
      inputSchema: { cwd: z.string() }
    },
    handleGetAppModules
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
    'run_instrumented_tests',
    {
      description: 'Run Android instrumentation tests through Gradle.',
      inputSchema: { cwd: z.string(), module: z.string().optional() }
    },
    (input) =>
      handleRunGradle({
        cwd: input.cwd,
        args: [gradleTaskForModule(input.module, 'connectedDebugAndroidTest')]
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
    'get_emulator_status',
    {
      description: 'Return readiness and plugin-ownership status for a requested AVD.',
      inputSchema: { avdName: avdNameSchema.optional() }
    },
    handleGetEmulatorStatus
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
    'wipe_emulator',
    {
      description: 'Safely reset a stopped AVD under an exclusive lease after exact destructive confirmation.',
      inputSchema: {
        avdName: avdNameSchema,
        confirmation: z.string(),
        headless: z.boolean().optional(),
        timeoutMs: z.number().int().positive().optional()
      }
    },
    handleWipeEmulator
  );

  server.registerTool(
    'get_device_info',
    {
      description: 'Return Android device properties from adb shell getprop.',
      inputSchema: { deviceId: z.string() }
    },
    handleGetDeviceInfo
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
    'start_logcat',
    {
      description: 'Start a tracked long-running logcat session and write output to a file.',
      inputSchema: { sessionId: z.string(), deviceId: z.string(), outputPath: z.string() }
    },
    handleStartLogcat
  );

  server.registerTool(
    'stop_logcat',
    {
      description: 'Stop a tracked long-running logcat session.',
      inputSchema: { sessionId: z.string() }
    },
    handleStopLogcat
  );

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

  server.registerTool(
    'capture_logcat',
    {
      description: 'Capture bounded logcat output and summarize crash lines.',
      inputSchema: { deviceId: z.string(), packageName: z.string().optional(), lines: z.number().int().positive().optional() }
    },
    handleCaptureLogcat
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

  server.registerTool(
    'inspect_performance_project',
    {
      description: 'Inspect a Gradle project and its performance configuration without writing.',
      inputSchema: { cwd: nonBlankStringSchema }
    },
    (input) => handleInspectPerformanceProject(input)
  );

  server.registerTool(
    'plan_performance_setup',
    {
      description: 'Return an exact read-only performance setup or manual-review plan.',
      inputSchema: { cwd: nonBlankStringSchema, configuration: z.unknown().optional() }
    },
    (input) => handlePlanPerformanceSetup(input)
  );

  server.registerTool(
    'apply_performance_setup',
    {
      description: 'Apply only a still-valid confirmed create-only performance setup plan.',
      inputSchema: { cwd: nonBlankStringSchema, confirmationToken: nonBlankStringSchema }
    },
    (input) => handleApplyPerformanceSetup(input)
  );

  server.registerTool(
    'run_performance_session',
    {
      description: 'Run one or more configured Macrobenchmark scenarios on an explicitly selected physical device.',
      inputSchema: {
        cwd: nonBlankStringSchema,
        deviceId: nonBlankStringSchema,
        outputDir: nonBlankStringSchema,
        scenarioIds: z.array(nonBlankStringSchema).min(1).max(100).refine((values) => new Set(values).size === values.length, 'scenarioIds must be unique').optional()
      }
    },
    async (input) => await handleRunPerformanceSession(input)
  );

  server.registerTool(
    'capture_perfetto_trace',
    {
      description: 'Capture a bounded Perfetto trace for an explicit device into an external output directory.',
      inputSchema: {
        cwd: nonBlankStringSchema,
        deviceId: nonBlankStringSchema,
        packageName: nonBlankStringSchema,
        outputDir: nonBlankStringSchema,
        durationMs: z.number().int().min(1_000).max(120_000),
        categories: z.array(nonBlankStringSchema).max(32).refine((values) => new Set(values).size === values.length, 'categories must be unique').optional(),
        sessionId: nonBlankStringSchema
      }
    },
    async (input) => await handleCapturePerfettoTrace(input)
  );

  server.registerTool(
    'update_performance_baseline',
    {
      description: 'Prepare a reviewed baseline update from an external passed performance summary.',
      inputSchema: { cwd: nonBlankStringSchema, summaryPath: nonBlankStringSchema, confirmationToken: nonBlankStringSchema.optional() }
    },
    (input) => handleUpdatePerformanceBaseline(input)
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
