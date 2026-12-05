import { buildLaunchAppArgs } from '../android/launch.js';
import type { CommandOptions, CommandResult } from '../shared/command.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';
import { gradleTaskForModule, type DetectedProject } from './gradle.js';

export interface BuildInstallLaunchInput {
  cwd: string;
  deviceId: string;
  module?: string;
  packageName?: string;
  activity?: string;
}

export interface BuildInstallLaunchDependencies {
  detectProject(cwd: string): DetectedProject;
  runGradle(project: DetectedProject, args: string[]): Promise<CommandResult>;
  findApks(gradleRoot: string, module: string, variant: string): string[];
  adb(args: string[], options?: CommandOptions): Promise<CommandResult>;
}

export interface BuildInstallLaunchResult {
  module: string;
  packageName: string;
  apkPath: string;
  steps: { build: string; install: string; launch: string };
}

const COMMAND = 'build install launch';

/**
 * Runs assembleDebug, installs the single resulting debug APK, and launches the app.
 * Ambiguous modules, application IDs, or APKs fail before any device change so the
 * caller can choose explicitly or fall back to the individual tools.
 */
export async function buildInstallLaunch(
  input: BuildInstallLaunchInput,
  dependencies: BuildInstallLaunchDependencies
): Promise<Success<BuildInstallLaunchResult> | Failure> {
  let project: DetectedProject;
  try {
    project = dependencies.detectProject(input.cwd);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail('GRADLE_NOT_FOUND', COMMAND, null, '', message, [
      `Check that cwd points inside an Android Gradle project: ${input.cwd}`
    ]);
  }

  const moduleName = input.module ?? (project.appModules.length === 1 ? project.appModules[0]!.name : undefined);
  if (!moduleName) {
    const names = project.appModules.map((module) => module.name).join(', ') || 'none';
    return fail('COMMAND_FAILED', COMMAND, null, '', `Pass module explicitly; detected app modules: ${names}.`);
  }

  const detectedIds = project.appModules.find((module) => module.name === moduleName)?.applicationIds ?? [];
  const packageName = input.packageName ?? (detectedIds.length === 1 ? detectedIds[0] : undefined);
  if (!packageName) {
    return fail(
      'APP_LAUNCH_FAILED',
      COMMAND,
      null,
      '',
      `Could not determine one applicationId for module ${moduleName} (found: ${detectedIds.join(', ') || 'none'}). Pass packageName.`
    );
  }

  const build = await dependencies.runGradle(project, [gradleTaskForModule(moduleName, 'assembleDebug')]);
  if (!build.ok) {
    return build;
  }

  const apks = dependencies.findApks(project.gradleRoot, moduleName, 'debug');
  if (apks.length !== 1) {
    return fail(
      'APK_NOT_FOUND',
      COMMAND,
      null,
      '',
      apks.length === 0
        ? `No debug APK was found for module ${moduleName} after the build.`
        : `Found ${apks.length} debug APKs for module ${moduleName}; use find_apk and install_apk to choose one.`
    );
  }
  const apkPath = apks[0]!;

  const install = await dependencies.adb(['-s', input.deviceId, 'install', '-r', apkPath], {
    timeoutMs: 120_000,
    classificationOnFailure: 'ADB_INSTALL_FAILED'
  });
  if (!install.ok) {
    return install;
  }

  const launch = await dependencies.adb(buildLaunchAppArgs(input.deviceId, packageName, input.activity), {
    timeoutMs: 30_000,
    classificationOnFailure: 'APP_LAUNCH_FAILED'
  });
  if (!launch.ok) {
    return launch;
  }

  return ok({
    module: moduleName,
    packageName,
    apkPath,
    steps: { build: build.command, install: install.command, launch: launch.command }
  });
}
