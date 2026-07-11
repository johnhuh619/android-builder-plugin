import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { adb, listDevices, parseAdbDevices, type AdbDevice } from './adb.js';
import { listAvds, type AvdInfo } from './avd.js';
import type { CommandResult } from '../shared/command.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

export interface EmulatorStatus {
  avdName: string;
  deviceId: string | null;
  state: 'stopped' | 'starting' | 'offline' | 'ready';
  owned: boolean;
  pid: number | null;
  bootCompleted: boolean;
  packageManagerReady: boolean;
  unlocked: boolean;
}

export interface EnsureEmulatorInput {
  avdName: string;
  headless?: boolean;
  coldBoot?: boolean;
  timeoutMs?: number;
}

export interface StopEmulatorInput {
  avdName: string;
}

export interface WipeEmulatorInput {
  avdName: string;
  confirmation: string;
  headless?: boolean;
  timeoutMs?: number;
}

export interface EmulatorDependencies {
  listAvds: typeof listAvds;
  listDevices(): Promise<AdbDevice[] | Failure>;
  adb(args: string[]): Promise<CommandResult>;
  emulatorExecutable: string;
  spawn(file: string, args: string[], options: SpawnOptions): ChildProcess;
  now(): number;
  sleep(milliseconds: number): Promise<void>;
  pollIntervalMs: number;
}

interface EmulatorStatusInput {
  avdName?: string;
}

interface OwnedEmulator {
  avdName: string;
  deviceId: string;
  child: ChildProcess;
}

const ownedEmulators = new Map<string, OwnedEmulator>();

function ownershipKey(avdName: string, deviceId: string): string {
  return `${avdName}\u0000${deviceId}`;
}

function executable(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

export function resolveEmulatorExecutable(
  env: NodeJS.ProcessEnv = process.env,
  homeDir = homedir(),
  pathExists: (path: string) => boolean = existsSync
): string {
  const emulatorName = executable('emulator');
  const sdkRoots = [
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    join(homeDir, 'Library', 'Android', 'sdk'),
    '/opt/homebrew/share/android-sdk',
    '/usr/local/share/android-sdk'
  ].filter((path): path is string => Boolean(path));
  const pathCandidates = (env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .map((directory) => join(directory, emulatorName));
  const candidates = [
    ...pathCandidates,
    join('/opt/homebrew/bin', emulatorName),
    join('/usr/local/bin', emulatorName),
    ...sdkRoots.filter((root) => pathExists(root)).map((root) => join(root, 'emulator', emulatorName))
  ];

  return candidates.find((path) => pathExists(path)) ?? emulatorName;
}

function defaultDependencies(): EmulatorDependencies {
  return {
    listAvds,
    listDevices: async () => {
      const result = await listDevices();
      return result.ok ? parseAdbDevices(result.stdout) : result;
    },
    adb: (args) => adb(args),
    emulatorExecutable: resolveEmulatorExecutable(),
    spawn: (file, args, options) => spawn(file, args, options),
    now: () => Date.now(),
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    pollIntervalMs: 1_000
  };
}

function avdFailure(avdName: string | undefined, avds: AvdInfo[]): Failure {
  const detail = avdName
    ? `Requested AVD was not found exactly once: ${avdName}`
    : `An explicit AVD name is required because discovery found ${avds.length} AVDs.`;
  return fail('AVD_NOT_FOUND', 'resolve emulator AVD', null, '', detail);
}

async function resolveAvd(
  input: EmulatorStatusInput,
  dependencies: EmulatorDependencies
): Promise<Success<{ avd: AvdInfo }> | Failure> {
  const discovered = await dependencies.listAvds();
  if (!discovered.ok) {
    return discovered;
  }

  if (!input.avdName) {
    return discovered.avds.length === 1 ? ok({ avd: discovered.avds[0]! }) : avdFailure(undefined, discovered.avds);
  }

  const matches = discovered.avds.filter((avd) => avd.name === input.avdName);
  return matches.length === 1 ? ok({ avd: matches[0]! }) : avdFailure(input.avdName, discovered.avds);
}

function stoppedStatus(avdName: string): EmulatorStatus {
  return {
    avdName,
    deviceId: null,
    state: 'stopped',
    owned: false,
    pid: null,
    bootCompleted: false,
    packageManagerReady: false,
    unlocked: false
  };
}

function applyOwnership(status: EmulatorStatus): EmulatorStatus {
  const owned = status.deviceId ? ownedEmulators.get(ownershipKey(status.avdName, status.deviceId)) : undefined;
  if (!owned) {
    return status;
  }

  return { ...status, owned: true, pid: owned.child.pid ?? null };
}

function parseEmulatorAvdName(stdout: string): string | null {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !/^OK$/i.test(line)) ?? null;
}

export async function getEmulatorStatus(
  input: EmulatorStatusInput = {},
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  const avd = await resolveAvd(input, dependencies);
  if (!avd.ok) {
    return avd;
  }

  const devices = await dependencies.listDevices();
  if (!Array.isArray(devices)) {
    return devices;
  }
  const emulatorDevices = devices.filter((device) => device.isEmulator);
  const matches: AdbDevice[] = [];
  for (const device of emulatorDevices) {
    const name = await dependencies.adb(['-s', device.id, 'emu', 'avd', 'name']);
    if (name.ok && parseEmulatorAvdName(name.stdout) === avd.avd.name) {
      matches.push(device);
    }
  }

  if (matches.length === 0) {
    return ok(stoppedStatus(avd.avd.name));
  }
  if (matches.length !== 1) {
    return fail('EMULATOR_BOOT_FAILED', 'get emulator status', null, '', `Multiple running emulators match AVD ${avd.avd.name}.`);
  }

  const device = matches[0]!;
  if (device.state !== 'device') {
    return ok(applyOwnership({ ...stoppedStatus(avd.avd.name), deviceId: device.id, state: 'offline' }));
  }

  const boot = await dependencies.adb(['-s', device.id, 'shell', 'getprop', 'sys.boot_completed']);
  const packages = await dependencies.adb(['-s', device.id, 'shell', 'pm', 'path', 'android']);
  const window = await dependencies.adb(['-s', device.id, 'shell', 'dumpsys', 'window']);
  const bootCompleted = boot.ok && boot.stdout.trim() === '1';
  const packageManagerReady = packages.ok && packages.stdout.trim().startsWith('package:');
  const unlocked =
    window.ok &&
    /mShowingLockscreen=false/.test(window.stdout) &&
    /mDreamingLockscreen=false/.test(window.stdout) &&
    /m(?:Awake|Interactive)=true/.test(window.stdout);

  return ok(applyOwnership({
    ...stoppedStatus(avd.avd.name),
    deviceId: device.id,
    state: bootCompleted && packageManagerReady && unlocked ? 'ready' : 'starting',
    bootCompleted,
    packageManagerReady,
    unlocked
  }));
}

function emulatorArgs(input: EnsureEmulatorInput, wipe = false): string[] {
  const args = ['-avd', input.avdName];
  if (wipe) {
    args.push('-wipe-data');
  }
  args.push('-no-snapshot-save');
  if (input.headless) {
    args.push('-no-window', '-no-audio');
  }
  if (input.coldBoot) {
    args.push('-no-snapshot-load');
  }
  return args;
}

function bootFailure(input: EnsureEmulatorInput, detail: string): Failure {
  return fail('EMULATOR_BOOT_FAILED', `ensure emulator ${input.avdName}`, null, '', detail, [
    `Check the emulator logs for AVD ${input.avdName}.`,
    'Verify that the selected AVD has a compatible system image.'
  ]);
}

async function startAndWait(
  input: EnsureEmulatorInput,
  dependencies: EmulatorDependencies,
  wipe = false
): Promise<Success<EmulatorStatus> | Failure> {
  let child: ChildProcess;
  try {
    child = dependencies.spawn(dependencies.emulatorExecutable, emulatorArgs(input, wipe), {
      shell: false,
      windowsHide: true,
      stdio: 'ignore'
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return bootFailure(input, message);
  }

  const deadline = dependencies.now() + (input.timeoutMs ?? 180_000);
  let discoveredKey: string | null = null;
  let childFailure: string | null = null;
  let resolveChildFailure: (detail: string) => void = () => undefined;
  const childFailed = new Promise<string>((resolve) => {
    resolveChildFailure = resolve;
  });
  const clearOwnership = (): void => {
    if (discoveredKey) {
      ownedEmulators.delete(discoveredKey);
    }
  };
  const recordChildFailure = (detail: string): void => {
    if (childFailure) {
      return;
    }
    childFailure = detail;
    clearOwnership();
    resolveChildFailure(detail);
  };
  child.once('error', (error) => recordChildFailure(error.message));
  child.once('exit', (code, signal) => recordChildFailure(`Emulator exited early with code=${code ?? 'null'} signal=${signal ?? 'null'}.`));

  for (;;) {
    const status = await Promise.race([
      getEmulatorStatus({ avdName: input.avdName }, dependencies),
      childFailed.then((detail) => bootFailure(input, detail))
    ]);
    if (!status.ok) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
      }
      clearOwnership();
      return status;
    }
    if (status.deviceId) {
      const key = ownershipKey(input.avdName, status.deviceId);
      if (!ownedEmulators.has(key)) {
        ownedEmulators.set(key, { avdName: input.avdName, deviceId: status.deviceId, child });
        child.once('close', () => ownedEmulators.delete(key));
      }
      discoveredKey = key;
      const ownedStatus = applyOwnership(status);
      if (ownedStatus.state === 'ready') {
        return ok(ownedStatus);
      }
    }
    if (dependencies.now() >= deadline) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
      }
      clearOwnership();
      return bootFailure(input, `Timed out waiting for ${input.avdName} to become ready.`);
    }
    await dependencies.sleep(dependencies.pollIntervalMs);
  }
}

export async function ensureEmulator(
  input: EnsureEmulatorInput,
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  const current = await getEmulatorStatus({ avdName: input.avdName }, dependencies);
  if (!current.ok || current.state === 'ready') {
    return current;
  }
  if (current.state !== 'stopped') {
    return bootFailure(input, `A matching emulator is ${current.state} but did not reach readiness.`);
  }
  return await startAndWait(input, dependencies);
}

export async function stopEmulator(
  input: StopEmulatorInput,
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  const matches = [...ownedEmulators.entries()].filter(([, owned]) => owned.avdName === input.avdName);
  if (matches.length !== 1) {
    return fail('EMULATOR_NOT_OWNED', 'stop emulator', null, '', `No plugin-owned emulator matches AVD ${input.avdName}.`);
  }
  const [key, owned] = matches[0]!;
  if (owned.child.exitCode !== null || owned.child.signalCode !== null) {
    ownedEmulators.delete(key);
    return fail('EMULATOR_NOT_OWNED', 'stop emulator', null, '', `The owned emulator process for ${input.avdName} has exited.`);
  }

  const identity = await dependencies.adb(['-s', owned.deviceId, 'emu', 'avd', 'name']);
  if (!identity.ok || parseEmulatorAvdName(identity.stdout) !== input.avdName) {
    ownedEmulators.delete(key);
    return fail(
      'EMULATOR_NOT_OWNED',
      'stop emulator',
      null,
      '',
      `Unable to verify plugin ownership of serial ${owned.deviceId} for AVD ${input.avdName}.`
    );
  }

  const result = await dependencies.adb(['-s', owned.deviceId, 'emu', 'kill']);
  if (!result.ok) {
    return result;
  }
  ownedEmulators.delete(key);
  return ok(stoppedStatus(input.avdName));
}

export async function wipeEmulator(
  input: WipeEmulatorInput,
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  if (input.confirmation !== `WIPE:${input.avdName}`) {
    return fail(
      'DESTRUCTIVE_CONFIRMATION_REQUIRED',
      'wipe emulator',
      null,
      '',
      `Confirmation must exactly equal WIPE:${input.avdName}.`
    );
  }

  const current = await getEmulatorStatus({ avdName: input.avdName }, dependencies);
  if (!current.ok) {
    return current;
  }
  if (current.state !== 'stopped') {
    return fail('COMMAND_FAILED', 'wipe emulator', null, '', `AVD ${input.avdName} must be stopped before wiping.`);
  }
  return await startAndWait(input, dependencies, true);
}

export async function resetEmulatorSessionsForTests(): Promise<void> {
  for (const owned of ownedEmulators.values()) {
    owned.child.kill('SIGTERM');
  }
  ownedEmulators.clear();
}
