import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { AdbDevice } from '../android/adb.js';
import type { AvdInfo } from '../android/avd.js';
import { detectProject } from '../project/gradle.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

export interface SessionDefaults {
  cwd?: string;
  module?: string;
  variant: string;
  applicationId?: string;
  deviceId?: string;
  avdName?: string;
  outputDir?: string;
}

export interface SessionDefaultsStore {
  get(): SessionDefaults | null;
  replace(value: SessionDefaults): SessionDefaults;
  clear(): SessionDefaults | null;
}

export interface SessionValidationDependencies {
  detectProject: typeof detectProject;
  listDevices(): Promise<AdbDevice[]>;
  listAvds(): Promise<Success<{ avds: AvdInfo[] }> | Failure>;
}

const SESSION_STRING_FIELDS = [
  'cwd',
  'module',
  'variant',
  'applicationId',
  'deviceId',
  'avdName',
  'outputDir'
] as const satisfies readonly (keyof SessionDefaults)[];

function definedFields(value: Partial<SessionDefaults>): Partial<SessionDefaults> {
  return Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as Partial<SessionDefaults>;
}

function sessionFailure(message: string): Failure {
  return fail('SESSION_INVALID', 'set session defaults', null, '', message);
}

function blankStringFailure(input: Partial<SessionDefaults>): Failure | null {
  for (const field of SESSION_STRING_FIELDS) {
    const value = input[field];
    if (value !== undefined && value.trim().length === 0) {
      return sessionFailure(`${field} must not be blank.`);
    }
  }

  return null;
}

export function createSessionDefaultsStore(): SessionDefaultsStore {
  let value: SessionDefaults | null = null;

  return {
    get: () => (value ? { ...value } : null),
    replace: (next) => {
      value = { ...next };
      return { ...value };
    },
    clear: () => {
      const previous = value ? { ...value } : null;
      value = null;
      return previous;
    }
  };
}

export function resolveSessionDefaults(stored: SessionDefaults | null, explicit: Partial<SessionDefaults>): SessionDefaults {
  return {
    ...stored,
    ...definedFields(explicit),
    variant: explicit.variant ?? stored?.variant ?? 'debug'
  };
}

export async function validateSessionDefaults(
  input: Partial<SessionDefaults>,
  dependencies: SessionValidationDependencies
): Promise<Success<{ defaults: SessionDefaults }> | Failure> {
  const blankFailure = blankStringFailure(input);
  if (blankFailure) {
    return blankFailure;
  }

  const defaults = resolveSessionDefaults(null, input);
  let projectRoot: string | undefined;

  if (input.cwd !== undefined) {
    try {
      const project = dependencies.detectProject(input.cwd);
      projectRoot = project.gradleRoot;
      defaults.cwd = projectRoot;

      if (input.module !== undefined && !project.appModules.some((module) => module.name === input.module)) {
        return sessionFailure(`Unknown Android app module: ${input.module}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return sessionFailure(`Unable to detect an Android Gradle project from ${input.cwd}: ${message}`);
    }
  } else if (input.module !== undefined) {
    return sessionFailure('A module requires a project cwd.');
  }

  if (input.outputDir !== undefined) {
    const absoluteOutputDir = isAbsolute(input.outputDir);
    if (!absoluteOutputDir && projectRoot === undefined) {
      return sessionFailure('A relative outputDir requires a project cwd.');
    }

    const outputDir = absoluteOutputDir ? input.outputDir : resolve(projectRoot!, input.outputDir);
    if (!absoluteOutputDir) {
      const relativeOutputDir = relative(projectRoot!, outputDir);
      if (
        relativeOutputDir === '..' ||
        relativeOutputDir.startsWith(`..${sep}`) ||
        isAbsolute(relativeOutputDir)
      ) {
        return sessionFailure('A relative outputDir must resolve inside the detected Gradle root.');
      }
    }

    defaults.outputDir = outputDir;
  }

  const devices = input.deviceId !== undefined ? await dependencies.listDevices() : undefined;
  const avds = input.avdName !== undefined ? await dependencies.listAvds() : undefined;

  if (input.deviceId !== undefined) {
    const matches = devices?.filter((device) => device.id === input.deviceId) ?? [];
    if (matches.length !== 1 || matches[0]?.state !== 'device') {
      return sessionFailure(`Requested device is unavailable or not ready: ${input.deviceId}`);
    }
  }

  if (avds !== undefined && !avds.ok) {
    return avds;
  }
  if (
    input.avdName !== undefined &&
    (avds?.avds.filter((avd) => avd.name === input.avdName).length ?? 0) !== 1
  ) {
    return sessionFailure(`Requested AVD was not found: ${input.avdName}`);
  }

  return ok({ defaults });
}
