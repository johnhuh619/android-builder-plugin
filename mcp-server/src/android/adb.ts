import { join } from 'node:path';
import { runCommand, type CommandOptions, type CommandResult } from '../shared/command.js';

export interface AdbDevice {
  id: string;
  state: string;
  isEmulator: boolean;
  details: Record<string, string>;
}

export function resolveAdbExecutable(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): string {
  const executable = platform === 'win32' ? 'adb.exe' : 'adb';
  const sdkRoot = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;

  return sdkRoot ? join(sdkRoot, 'platform-tools', executable) : executable;
}

export function parseAdbDevices(output: string): AdbDevice[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && line !== 'List of devices attached')
    .map((line) => {
      const [id = '', state = '', ...detailParts] = line.split(/\s+/);
      const details = Object.fromEntries(
        detailParts
          .map((part) => {
            const separator = part.indexOf(':');
            return separator === -1 ? undefined : [part.slice(0, separator), part.slice(separator + 1)];
          })
          .filter((entry): entry is [string, string] => Boolean(entry))
      );

      return {
        id,
        state,
        isEmulator: id.startsWith('emulator-'),
        details
      };
    });
}

export async function adb(args: string[], options: CommandOptions = {}): Promise<CommandResult> {
  return await runCommand(resolveAdbExecutable(options.env), args, {
    ...options,
    timeoutMs: options.timeoutMs ?? 30_000,
    classificationOnFailure: options.classificationOnFailure ?? 'COMMAND_FAILED'
  });
}

export async function listDevices(): Promise<CommandResult> {
  return await adb(['devices', '-l']);
}
