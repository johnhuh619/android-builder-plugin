import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runCommand, type CommandOptions, type CommandResult } from '../shared/command.js';

export interface AdbDevice {
  id: string;
  state: string;
  isEmulator: boolean;
  details: Record<string, string>;
}

/**
 * Default SDK roots to probe when neither ANDROID_HOME nor ANDROID_SDK_ROOT is set.
 * The MCP server is often launched without the user's shell profile, so those env
 * vars can be absent even when the SDK is installed at the platform default path.
 */
function defaultSdkRoots(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const home = env.HOME ?? env.USERPROFILE ?? homedir();
  const roots: string[] = [];
  if (!home) return roots;
  if (platform === 'darwin') {
    roots.push(join(home, 'Library', 'Android', 'sdk'));
  } else if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA;
    if (localAppData) roots.push(join(localAppData, 'Android', 'Sdk'));
    roots.push(join(home, 'AppData', 'Local', 'Android', 'Sdk'));
  } else {
    roots.push(join(home, 'Android', 'Sdk'));
  }
  return roots;
}

export function resolveAdbExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  const executable = platform === 'win32' ? 'adb.exe' : 'adb';
  const sdkRoot = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;

  // Prefer an explicit SDK root from the environment.
  if (sdkRoot) {
    return join(sdkRoot, 'platform-tools', executable);
  }

  // Env vars absent: probe the platform default SDK locations and use the first
  // one that actually contains adb. This keeps the tool working when the server
  // process does not inherit ANDROID_HOME/ANDROID_SDK_ROOT.
  for (const root of defaultSdkRoots(env, platform)) {
    const candidate = join(root, 'platform-tools', executable);
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  // Last resort: rely on PATH (works when platform-tools is on PATH).
  return executable;
}

export function getAdbCommandEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return env ? { ...process.env, ...env } : process.env;
}

/**
 * Gradle reads the SDK location from local.properties or ANDROID_HOME. When the MCP
 * server starts without either SDK variable, point Gradle at the same default SDK root
 * that adb discovery uses so builds work without a hand-written local.properties.
 */
export function gradleSdkEnv(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  pathExists: (path: string) => boolean = existsSync
): NodeJS.ProcessEnv | undefined {
  if (env.ANDROID_HOME || env.ANDROID_SDK_ROOT) {
    return undefined;
  }
  const sdkRoot = defaultSdkRoots(env, platform).find((root) => pathExists(root));
  return sdkRoot ? { ANDROID_HOME: sdkRoot } : undefined;
}

function parseDeviceDetails(detailsText: string, options: { preserveAsReason?: boolean } = {}): Record<string, string> {
  if (options.preserveAsReason) {
    return detailsText ? { reason: detailsText } : {};
  }

  const keyValueDetails = Object.fromEntries(
    detailsText
      .split(/\s+/)
      .map((part) => {
        const separator = part.indexOf(':');
        return separator === -1 ? undefined : [part.slice(0, separator), part.slice(separator + 1)];
      })
      .filter((entry): entry is [string, string] => Boolean(entry))
  );

  if (Object.keys(keyValueDetails).length > 0) {
    return keyValueDetails;
  }

  return detailsText ? { reason: detailsText } : {};
}

export function parseAdbDevices(output: string): AdbDevice[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && line !== 'List of devices attached')
    .map((line) => {
      const [, id = '', remainder = ''] = line.match(/^(\S+)\s*(.*)$/) ?? [];
      const noPermissionsMatch = remainder.match(/^(no permissions)(?:\s+(.*))?$/);
      const [, singleWordState = '', detailsText = ''] = remainder.match(/^(\S+)(?:\s+(.*))?$/) ?? [];
      const state = noPermissionsMatch?.[1] ?? singleWordState;
      const details = parseDeviceDetails(noPermissionsMatch?.[2] ?? detailsText, {
        preserveAsReason: Boolean(noPermissionsMatch)
      });

      return {
        id,
        state,
        isEmulator: id.startsWith('emulator-'),
        details
      };
    });
}

export async function adb(args: string[], options: CommandOptions = {}): Promise<CommandResult> {
  const env = getAdbCommandEnv(options.env);

  return await runCommand(resolveAdbExecutable(env), args, {
    ...options,
    env,
    timeoutMs: options.timeoutMs ?? 30_000,
    classificationOnFailure: options.classificationOnFailure ?? 'COMMAND_FAILED'
  });
}

export async function listDevices(): Promise<CommandResult> {
  return await adb(['devices', '-l']);
}
