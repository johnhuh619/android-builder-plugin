import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { runCommand, type CommandOptions } from '../shared/command.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

export interface AvdInfo {
  name: string;
  path: string | null;
  target: string | null;
  apiLevel: number | null;
  abi: string | null;
  device: string | null;
}

export interface AvdDiscoveryDependencies {
  env: NodeJS.ProcessEnv;
  homeDir: string;
  pathExists(path: string): boolean;
  readText(path: string): string;
  run: typeof runCommand;
}

function defaultDependencies(): AvdDiscoveryDependencies {
  return {
    env: process.env,
    homeDir: homedir(),
    pathExists: existsSync,
    readText: (path) => readFileSync(path, 'utf8'),
    run: runCommand
  };
}

function executable(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

function resolveEmulatorExecutable(dependencies: AvdDiscoveryDependencies): string {
  const emulatorName = executable('emulator');
  const sdkRoots = [
    dependencies.env.ANDROID_HOME,
    dependencies.env.ANDROID_SDK_ROOT,
    join(dependencies.homeDir, 'Library', 'Android', 'sdk'),
    '/opt/homebrew/share/android-sdk',
    '/usr/local/share/android-sdk'
  ].filter((path): path is string => Boolean(path));
  const pathCandidates = (dependencies.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((directory) => join(directory, emulatorName));
  const candidates = [
    ...pathCandidates,
    join('/opt/homebrew/bin', emulatorName),
    join('/usr/local/bin', emulatorName),
    ...sdkRoots.filter((root) => dependencies.pathExists(root)).map((root) => join(root, 'emulator', emulatorName))
  ];

  return candidates.find((path) => dependencies.pathExists(path)) ?? emulatorName;
}

function parseProperties(contents: string): Record<string, string> {
  return Object.fromEntries(
    contents
      .split(/\r?\n/)
      .map((line) => {
        const separator = line.indexOf('=');
        return separator === -1 ? undefined : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
      })
      .filter((entry): entry is [string, string] => Boolean(entry?.[0]))
  );
}

function apiLevel(...values: Array<string | undefined>): number | null {
  for (const value of values) {
    const match = value?.match(/android-(\d+(?:\.\d+)?)/i);
    if (match) {
      return Number(match[1]);
    }
  }

  return null;
}

function avdInfo(name: string, dependencies: AvdDiscoveryDependencies): AvdInfo {
  const iniPath = join(dependencies.homeDir, '.android', 'avd', `${name}.ini`);
  const ini = dependencies.pathExists(iniPath) ? parseProperties(dependencies.readText(iniPath)) : {};
  const path = ini.path || (ini['path.rel'] ? resolve(join(dependencies.homeDir, '.android'), ini['path.rel']) : null);
  const configPath = path ? join(path, 'config.ini') : null;
  const config = configPath && dependencies.pathExists(configPath) ? parseProperties(dependencies.readText(configPath)) : {};
  const target = config.target || ini.target || null;

  return {
    name,
    path,
    target,
    apiLevel: apiLevel(target ?? undefined, config['image.sysdir.1']),
    abi: config['abi.type'] ?? null,
    device: config['hw.device.name'] ?? null
  };
}

export async function listAvds(
  dependencies: AvdDiscoveryDependencies = defaultDependencies(),
  options: CommandOptions = {}
): Promise<Success<{ avds: AvdInfo[] }> | Failure> {
  const emulator = resolveEmulatorExecutable(dependencies);
  const result = await dependencies.run(emulator, ['-list-avds'], {
    ...options,
    env: dependencies.env,
    timeoutMs: options.timeoutMs ?? 30_000,
    classificationOnFailure: 'COMMAND_FAILED'
  });

  if (!result.ok) {
    return result;
  }

  const names = [...new Set(result.stdout.split(/\r?\n/).map((name) => name.trim()).filter(Boolean))].sort();
  return ok({ avds: names.map((name) => avdInfo(name, dependencies)) });
}
