import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { adb, parseAdbDevices, type AdbDevice } from './adb.js';
import { listAvds, type AvdInfo } from './avd.js';
import {
  acquireExclusiveAvdLease,
  openConsolePortReporter,
  resetAvdData,
  type AvdExclusiveLease,
  type EmulatorConsoleReporter,
  type OperationDeadline
} from './emulatorRuntime.js';
import type { CommandOptions, CommandResult } from '../shared/command.js';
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
  listAvds(options?: CommandOptions): ReturnType<typeof listAvds>;
  listDevices(options?: CommandOptions): Promise<AdbDevice[] | Failure>;
  adb(args: string[], options?: CommandOptions): Promise<CommandResult>;
  emulatorExecutable: string;
  spawn(file: string, args: string[], options: SpawnOptions): ChildProcess;
  now(): number;
  sleep(milliseconds: number): Promise<void>;
  pollIntervalMs: number;
  openConsolePortReporter(timeoutMs: number): Promise<Success<{ reporter: EmulatorConsoleReporter }> | Failure>;
  acquireExclusiveAvdLease(avdPath: string, timeoutMs: number): Promise<Success<{ lease: AvdExclusiveLease }> | Failure>;
  resetAvdData(
    avdName: string,
    lease: AvdExclusiveLease,
    operation: OperationDeadline
  ): Promise<Success<{ avdPath: string; removed: string[] }> | Failure>;
}

interface EmulatorStatusInput {
  avdName?: string;
}

interface OwnedEmulator {
  avdName: string;
  deviceId: string | null;
  child: ChildProcess;
}

const ownedEmulators = new Map<string, OwnedEmulator>();
const avdMutationTails = new Map<string, Promise<void>>();
const CHILD_TERMINATION_GRACE_MS = 1_000;
const STOP_TIMEOUT_MS = 30_000;

function deleteOwnershipIfChild(avdName: string, child: ChildProcess): void {
  if (ownedEmulators.get(avdName)?.child === child) {
    ownedEmulators.delete(avdName);
  }
}

function isChildTerminated(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function signalChildOnceAndWait(
  child: ChildProcess,
  signal: NodeJS.Signals,
  dependencies: EmulatorDependencies
): Promise<boolean> {
  if (isChildTerminated(child)) {
    return true;
  }

  let observedTermination = false;
  let finish: () => void = () => undefined;
  const terminated = new Promise<void>((resolve) => {
    finish = () => {
      observedTermination = true;
      resolve();
    };
    child.once('exit', finish);
    child.once('close', finish);
  });

  try {
    child.kill(signal);
  } catch {
    // A close event may still follow a failed signal attempt.
  }

  if (!isChildTerminated(child) && !observedTermination) {
    await Promise.race([terminated, dependencies.sleep(CHILD_TERMINATION_GRACE_MS)]);
  }
  child.off('exit', finish);
  child.off('close', finish);

  return observedTermination || isChildTerminated(child);
}

async function signalChildAndWait(child: ChildProcess, dependencies: EmulatorDependencies): Promise<boolean> {
  if (await signalChildOnceAndWait(child, 'SIGTERM', dependencies)) {
    return true;
  }

  return await signalChildOnceAndWait(child, 'SIGKILL', dependencies);
}

async function withAvdMutation<T>(
  avdName: string,
  deadline: number,
  now: () => number,
  timeoutFailure: () => T,
  operation: () => Promise<T>
): Promise<T> {
  const previousTail = avdMutationTails.get(avdName);
  const previous = (previousTail ?? Promise.resolve()).catch(() => undefined);
  let release: () => void = () => undefined;
  const turn = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => turn);
  avdMutationTails.set(avdName, tail);

  const releaseTimedOutTurn = (): T => {
    release();
    void tail.then(() => {
      if (avdMutationTails.get(avdName) === tail) {
        avdMutationTails.delete(avdName);
      }
    });
    return timeoutFailure();
  };
  if (!previousTail) {
    try {
      return await operation();
    } finally {
      release();
      if (avdMutationTails.get(avdName) === tail) {
        avdMutationTails.delete(avdName);
      }
    }
  }

  const remaining = Math.floor(deadline - now());
  if (remaining <= 0) {
    return releaseTimedOutTurn();
  }

  let timeout: NodeJS.Timeout | undefined;
  const predecessorFinished = await Promise.race([
    previous.then(() => true),
    new Promise<false>((resolve) => {
      timeout = setTimeout(() => resolve(false), remaining);
    })
  ]);
  if (timeout) clearTimeout(timeout);
  if (!predecessorFinished || now() >= deadline) {
    return releaseTimedOutTurn();
  }

  try {
    return await operation();
  } finally {
    release();
    if (avdMutationTails.get(avdName) === tail) {
      avdMutationTails.delete(avdName);
    }
  }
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
    listAvds: (options) => listAvds(undefined, options),
    listDevices: async (options) => {
      const result = await adb(['devices', '-l'], options);
      return result.ok ? parseAdbDevices(result.stdout) : result;
    },
    adb: (args, options) => adb(args, options),
    emulatorExecutable: resolveEmulatorExecutable(),
    spawn: (file, args, options) => spawn(file, args, options),
    now: () => Date.now(),
    sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    pollIntervalMs: 1_000,
    openConsolePortReporter,
    acquireExclusiveAvdLease,
    resetAvdData
  };
}

function avdFailure(avdName: string | undefined, avds: AvdInfo[]): Failure {
  const detail = avdName
    ? `Requested AVD was not found exactly once: ${avdName}`
    : `An explicit AVD name is required because discovery found ${avds.length} AVDs.`;
  return fail('AVD_NOT_FOUND', 'resolve emulator AVD', null, '', detail);
}

function blankAvdNameFailure(command: string): Failure {
  return fail('AVD_NOT_FOUND', command, null, '', 'avdName must not be blank.');
}

function deadlineFailure(avdName: string): Failure {
  return fail('EMULATOR_BOOT_FAILED', `ensure emulator ${avdName}`, null, '', `Timed out waiting for ${avdName} to become ready.`);
}

function wipeDeadlineFailure(avdName: string): Failure {
  return fail('COMMAND_TIMEOUT', 'wipe emulator', null, '', `Timed out before resetting or launching ${avdName}.`);
}

type DeadlineFailure = (avdName: string) => Failure;

function remainingProbeOptions(
  dependencies: EmulatorDependencies,
  deadline: number | undefined
): CommandOptions | null {
  if (deadline === undefined) {
    return {};
  }

  const timeoutMs = Math.floor(deadline - dependencies.now());
  return timeoutMs > 0 ? { timeoutMs } : null;
}

async function resolveAvd(
  input: EmulatorStatusInput,
  dependencies: EmulatorDependencies,
  deadline?: number,
  onDeadline: DeadlineFailure = deadlineFailure
): Promise<Success<{ avd: AvdInfo }> | Failure> {
  const options = remainingProbeOptions(dependencies, deadline);
  if (!options) {
    return onDeadline(input.avdName ?? 'requested AVD');
  }
  const discovered = await dependencies.listAvds(options);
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
  const owned = ownedEmulators.get(status.avdName);
  if (!owned) {
    return status;
  }

  if (isChildTerminated(owned.child)) {
    deleteOwnershipIfChild(status.avdName, owned.child);
    return status;
  }

  if (owned.deviceId === null) {
    if (status.deviceId !== null) {
      return status;
    }
    return { ...status, state: 'starting', owned: true, pid: owned.child.pid ?? null };
  }
  if (status.deviceId !== owned.deviceId) {
    return status;
  }

  return { ...status, owned: true, pid: owned.child.pid ?? null };
}

function stoppedOrPendingStatus(avdName: string): EmulatorStatus {
  const owned = ownedEmulators.get(avdName);
  if (!owned || isChildTerminated(owned.child)) {
    if (owned) deleteOwnershipIfChild(avdName, owned.child);
    return stoppedStatus(avdName);
  }

  return applyOwnership({
    ...stoppedStatus(avdName),
    deviceId: owned.deviceId,
    state: 'starting'
  });
}

function parseEmulatorAvdName(stdout: string): string | null {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 1 || lines.length > 2 || (lines.length === 2 && lines[1] !== 'OK')) {
    return null;
  }

  const name = lines[0]!;
  if (/^(?:OK$|KO\b|WARNING\b|ERROR\b)/i.test(name) || /[\u0000-\u001f\u007f]/.test(name)) {
    return null;
  }

  return name;
}

function isUnlockedInteractiveWindow(stdout: string): boolean {
  const lockscreenHidden =
    /mShowingLockscreen=false/.test(stdout) ||
    /isStatusBarKeyguard=false/.test(stdout) ||
    /mKeyguardShowing=false/.test(stdout) ||
    /isKeyguardShowing=false/.test(stdout);
  const lockscreenVisible =
    /mShowingLockscreen=true/.test(stdout) ||
    /isStatusBarKeyguard=true/.test(stdout) ||
    /mKeyguardShowing=true/.test(stdout) ||
    /isKeyguardShowing=true/.test(stdout);
  const dreamHidden =
    /mDreamingLockscreen=false/.test(stdout) ||
    /mShowingDream=false/.test(stdout);
  const dreamVisible =
    /mDreamingLockscreen=true/.test(stdout) ||
    /mShowingDream=true/.test(stdout);
  const interactive = /m(?:Awake|Interactive)=true/.test(stdout);

  return lockscreenHidden && !lockscreenVisible && dreamHidden && !dreamVisible && interactive;
}

export async function getEmulatorStatus(
  input: EmulatorStatusInput = {},
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  if (input.avdName !== undefined && input.avdName.trim().length === 0) {
    return blankAvdNameFailure('get emulator status');
  }
  const avd = await resolveAvd(input, dependencies);
  if (!avd.ok) {
    return avd;
  }

  return await getResolvedEmulatorStatus(avd.avd, dependencies);
}

async function getResolvedEmulatorStatus(
  avd: AvdInfo,
  dependencies: EmulatorDependencies,
  deadline?: number,
  expectedDeviceId?: string,
  onDeadline: DeadlineFailure = deadlineFailure
): Promise<Success<EmulatorStatus> | Failure> {
  const listOptions = remainingProbeOptions(dependencies, deadline);
  if (!listOptions) {
    return onDeadline(avd.name);
  }
  const devices = await dependencies.listDevices(listOptions);
  if (!Array.isArray(devices)) {
    return devices;
  }
  const emulatorDevices = devices.filter(
    (device) => device.isEmulator && (expectedDeviceId === undefined || device.id === expectedDeviceId)
  );
  if (expectedDeviceId !== undefined && emulatorDevices.length === 0) {
    return ok(stoppedOrPendingStatus(avd.name));
  }
  const matches: AdbDevice[] = [];
  for (const device of emulatorDevices) {
    const nameOptions = remainingProbeOptions(dependencies, deadline);
    if (!nameOptions) {
      return onDeadline(avd.name);
    }
    const name = await dependencies.adb(['-s', device.id, 'emu', 'avd', 'name'], nameOptions);
    if (!name.ok) {
      return fail(
        'EMULATOR_BOOT_FAILED',
        'get emulator status',
        name.exitCode,
        name.stdoutTail,
        `Unable to identify visible emulator ${device.id}: ${name.stderrTail}`
      );
    }
    const emulatorAvdName = parseEmulatorAvdName(name.stdout);
    if (!emulatorAvdName) {
      return fail(
        'EMULATOR_BOOT_FAILED',
        'get emulator status',
        name.exitCode,
        name.stdout,
        `Visible emulator ${device.id} returned malformed AVD-name output.`
      );
    }
    if (expectedDeviceId !== undefined && emulatorAvdName !== avd.name) {
      return fail(
        'EMULATOR_BOOT_FAILED',
        'get emulator status',
        null,
        name.stdout,
        `Spawned emulator serial ${expectedDeviceId} identifies AVD ${emulatorAvdName}, not ${avd.name}.`
      );
    }
    if (emulatorAvdName === avd.name) {
      matches.push(device);
    }
  }

  if (matches.length === 0) {
    return ok(stoppedOrPendingStatus(avd.name));
  }
  if (matches.length !== 1) {
    return fail('EMULATOR_BOOT_FAILED', 'get emulator status', null, '', `Multiple running emulators match AVD ${avd.name}.`);
  }

  const device = matches[0]!;
  if (device.state !== 'device') {
    return ok(applyOwnership({ ...stoppedStatus(avd.name), deviceId: device.id, state: 'offline' }));
  }

  const bootOptions = remainingProbeOptions(dependencies, deadline);
  if (!bootOptions) {
    return onDeadline(avd.name);
  }
  const boot = await dependencies.adb(
    ['-s', device.id, 'shell', 'getprop', 'sys.boot_completed'],
    bootOptions
  );
  const packageOptions = remainingProbeOptions(dependencies, deadline);
  if (!packageOptions) {
    return onDeadline(avd.name);
  }
  const packages = await dependencies.adb(['-s', device.id, 'shell', 'pm', 'path', 'android'], packageOptions);
  const windowOptions = remainingProbeOptions(dependencies, deadline);
  if (!windowOptions) {
    return onDeadline(avd.name);
  }
  const window = await dependencies.adb(['-s', device.id, 'shell', 'dumpsys', 'window'], windowOptions);
  const bootCompleted = boot.ok && boot.stdout.trim() === '1';
  const packageManagerReady = packages.ok && packages.stdout.trim().startsWith('package:');
  const unlocked = window.ok && isUnlockedInteractiveWindow(window.stdout);

  return ok(applyOwnership({
    ...stoppedStatus(avd.name),
    deviceId: device.id,
    state: bootCompleted && packageManagerReady && unlocked ? 'ready' : 'starting',
    bootCompleted,
    packageManagerReady,
    unlocked
  }));
}

function emulatorArgs(input: EnsureEmulatorInput, reportArgument: string): string[] {
  const args = ['-avd', input.avdName, '-report-console', reportArgument, '-no-snapshot-save'];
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

function stopTimeoutFailure(deviceId: string | null): Failure {
  const target = deviceId ? `owned emulator serial ${deviceId}` : 'the plugin-owned emulator process';
  return fail(
    'COMMAND_TIMEOUT',
    'stop emulator',
    null,
    '',
    `Timed out waiting for ${target} to stop.`
  );
}

async function terminateSpawnedChild(
  input: EnsureEmulatorInput,
  child: ChildProcess,
  dependencies: EmulatorDependencies,
  cause: string
): Promise<Failure | null> {
  if (await signalChildAndWait(child, dependencies)) {
    return null;
  }

  const pid = child.pid ?? 'unknown';
  return bootFailure(
    input,
    `${cause} Unable to confirm termination of spawned emulator process ${pid} after SIGTERM and SIGKILL.`
  );
}

async function startAndWait(
  input: EnsureEmulatorInput,
  avd: AvdInfo,
  dependencies: EmulatorDependencies,
  deadline: number
): Promise<Success<EmulatorStatus> | Failure> {
  const existing = ownedEmulators.get(avd.name);
  if (existing && !isChildTerminated(existing.child)) {
    return bootFailure(input, `A plugin-owned emulator process for ${avd.name} is already pending or running.`);
  }
  if (existing) {
    deleteOwnershipIfChild(avd.name, existing.child);
  }

  const reporterOptions = remainingProbeOptions(dependencies, deadline);
  if (!reporterOptions?.timeoutMs) {
    return deadlineFailure(avd.name);
  }
  const openedReporter = await dependencies.openConsolePortReporter(reporterOptions.timeoutMs);
  if (!openedReporter.ok) {
    return openedReporter;
  }
  const reporter = openedReporter.reporter;

  const spawnOptions = remainingProbeOptions(dependencies, deadline);
  if (!spawnOptions) {
    await reporter.close();
    return deadlineFailure(avd.name);
  }

  let child: ChildProcess;
  try {
    child = dependencies.spawn(dependencies.emulatorExecutable, emulatorArgs(input, reporter.reportArgument), {
      shell: false,
      windowsHide: true,
      stdio: 'ignore'
    });
  } catch (error) {
    await reporter.close();
    const message = error instanceof Error ? error.message : String(error);
    return bootFailure(input, message);
  }

  const owned: OwnedEmulator = { avdName: avd.name, deviceId: null, child };
  ownedEmulators.set(avd.name, owned);
  let childFailure: string | null = null;
  let resolveChildFailure: (detail: string) => void = () => undefined;
  const childFailed = new Promise<string>((resolve) => {
    resolveChildFailure = resolve;
  });
  const clearOwnership = (): void => {
    deleteOwnershipIfChild(avd.name, child);
  };
  const recordChildFailure = (detail: string): void => {
    if (childFailure) {
      return;
    }
    childFailure = detail;
    resolveChildFailure(detail);
  };
  child.on('error', (error) => recordChildFailure(error.message));
  child.once('exit', (code, signal) => {
    clearOwnership();
    recordChildFailure(`Emulator exited early with code=${code ?? 'null'} signal=${signal ?? 'null'}.`);
  });
  child.once('close', clearOwnership);

  const report = await Promise.race([
    reporter.reportedDevice,
    childFailed.then((detail) => bootFailure(input, detail))
  ]);
  await reporter.close();
  if (!report.ok) {
    const cleanupFailure = await terminateSpawnedChild(
      input,
      child,
      dependencies,
      report.stderrTail || report.command
    );
    if (cleanupFailure) {
      return cleanupFailure;
    }
    clearOwnership();
    return report;
  }
  if (ownedEmulators.get(avd.name) !== owned || isChildTerminated(child)) {
    clearOwnership();
    return bootFailure(input, 'The spawned emulator exited before its reported serial could be owned.');
  }
  owned.deviceId = report.deviceId;

  for (;;) {
    const status = await Promise.race([
      getResolvedEmulatorStatus(avd, dependencies, deadline, report.deviceId),
      childFailed.then((detail) => bootFailure(input, detail))
    ]);
    if (!status.ok) {
      const cleanupFailure = await terminateSpawnedChild(
        input,
        child,
        dependencies,
        status.stderrTail || status.command
      );
      if (cleanupFailure) {
        return cleanupFailure;
      }
      clearOwnership();
      return status;
    }
    if (status.state === 'ready' && status.deviceId === report.deviceId && status.owned) {
      return ok(status);
    }
    const remainingBeforeSleep = Math.floor(deadline - dependencies.now());
    if (remainingBeforeSleep <= 0) {
      const detail = `Timed out waiting for ${input.avdName} to become ready.`;
      const cleanupFailure = await terminateSpawnedChild(input, child, dependencies, detail);
      if (cleanupFailure) {
        return cleanupFailure;
      }
      clearOwnership();
      return bootFailure(input, detail);
    }
    const failedDuringSleep = await Promise.race([
      dependencies.sleep(Math.min(dependencies.pollIntervalMs, remainingBeforeSleep)).then(() => null),
      childFailed
    ]);
    if (failedDuringSleep) {
      const cleanupFailure = await terminateSpawnedChild(input, child, dependencies, failedDuringSleep);
      if (cleanupFailure) {
        return cleanupFailure;
      }
      clearOwnership();
      return bootFailure(input, failedDuringSleep);
    }
  }
}

export async function ensureEmulator(
  input: EnsureEmulatorInput,
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  const deadline = dependencies.now() + (input.timeoutMs ?? 180_000);
  if (input.avdName.trim().length === 0) {
    return blankAvdNameFailure('ensure emulator');
  }
  return await withAvdMutation(input.avdName, deadline, dependencies.now, () => deadlineFailure(input.avdName), async () => {
    const avd = await resolveAvd({ avdName: input.avdName }, dependencies, deadline);
    if (!avd.ok) {
      return avd;
    }
    const existing = ownedEmulators.get(input.avdName);
    if (existing && !isChildTerminated(existing.child)) {
      if (existing.deviceId === null) {
        return bootFailure(
          input,
          `A plugin-owned emulator process for ${input.avdName} is still pending without a reported serial.`
        );
      }
      const ownedStatus = await getResolvedEmulatorStatus(
        avd.avd,
        dependencies,
        deadline,
        existing.deviceId
      );
      if (!ownedStatus.ok || ownedStatus.state === 'ready') {
        return ownedStatus;
      }
      return bootFailure(input, `The plugin-owned emulator ${existing.deviceId} is ${ownedStatus.state}.`);
    }
    if (existing) {
      deleteOwnershipIfChild(input.avdName, existing.child);
    }

    const current = await getResolvedEmulatorStatus(avd.avd, dependencies, deadline);
    if (!current.ok || current.state === 'ready') {
      return current;
    }
    if (current.state !== 'stopped') {
      return bootFailure(input, `A matching emulator is ${current.state} but did not reach readiness.`);
    }
    if (!remainingProbeOptions(dependencies, deadline)) {
      return deadlineFailure(input.avdName);
    }
    return await startAndWait(input, avd.avd, dependencies, deadline);
  });
}

export async function stopEmulator(
  input: StopEmulatorInput,
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  const deadline = dependencies.now() + STOP_TIMEOUT_MS;
  if (input.avdName.trim().length === 0) {
    return blankAvdNameFailure('stop emulator');
  }
  return await withAvdMutation(input.avdName, deadline, dependencies.now, () => stopTimeoutFailure(null), async () => {
    const owned = ownedEmulators.get(input.avdName);
    if (!owned) {
      return fail('EMULATOR_NOT_OWNED', 'stop emulator', null, '', `No plugin-owned emulator matches AVD ${input.avdName}.`);
    }
    if (isChildTerminated(owned.child)) {
      deleteOwnershipIfChild(input.avdName, owned.child);
      return fail('EMULATOR_NOT_OWNED', 'stop emulator', null, '', `The owned emulator process for ${input.avdName} has exited.`);
    }

    if (!(await signalChildAndWait(owned.child, dependencies))) {
      return fail(
        'COMMAND_FAILED',
        'stop emulator',
        null,
        '',
        `Unable to confirm termination of the plugin-owned emulator process ${owned.child.pid ?? 'unknown'}; ownership was retained for retry.`
      );
    }
    if (owned.deviceId === null) {
      deleteOwnershipIfChild(input.avdName, owned.child);
      return ok(stoppedStatus(input.avdName));
    }

    for (;;) {
      const listOptions = remainingProbeOptions(dependencies, deadline);
      if (!listOptions) {
        return stopTimeoutFailure(owned.deviceId);
      }
      const devices = await dependencies.listDevices(listOptions);
      if (!Array.isArray(devices)) {
        return devices;
      }
      if (!devices.some((device) => device.id === owned.deviceId)) {
        deleteOwnershipIfChild(input.avdName, owned.child);
        return ok(stoppedStatus(input.avdName));
      }
      const remainingBeforeSleep = Math.floor(deadline - dependencies.now());
      if (remainingBeforeSleep <= 0) {
        return stopTimeoutFailure(owned.deviceId);
      }
      await dependencies.sleep(Math.min(dependencies.pollIntervalMs, remainingBeforeSleep));
    }
  });
}

export async function wipeEmulator(
  input: WipeEmulatorInput,
  dependencies: EmulatorDependencies = defaultDependencies()
): Promise<Success<EmulatorStatus> | Failure> {
  const deadline = dependencies.now() + (input.timeoutMs ?? 180_000);
  if (input.confirmation !== `WIPE:${input.avdName}`) {
    return fail(
      'DESTRUCTIVE_CONFIRMATION_REQUIRED',
      'wipe emulator',
      null,
      '',
      `Confirmation must exactly equal WIPE:${input.avdName}.`
    );
  }
  if (input.avdName.trim().length === 0) {
    return blankAvdNameFailure('wipe emulator');
  }
  return await withAvdMutation(input.avdName, deadline, dependencies.now, () => wipeDeadlineFailure(input.avdName), async () => {
    const avd = await resolveAvd({ avdName: input.avdName }, dependencies, deadline, wipeDeadlineFailure);
    if (!avd.ok) {
      return avd;
    }
    if (!avd.avd.path) {
      return fail('COMMAND_FAILED', 'wipe emulator', null, '', `AVD ${input.avdName} has no validated data path.`);
    }
    const existing = ownedEmulators.get(input.avdName);
    if (existing && !isChildTerminated(existing.child)) {
      return fail('COMMAND_FAILED', 'wipe emulator', null, '', `AVD ${input.avdName} has a plugin-owned process and must be stopped before wiping.`);
    }
    if (existing) {
      deleteOwnershipIfChild(input.avdName, existing.child);
    }

    const current = await getResolvedEmulatorStatus(avd.avd, dependencies, deadline, undefined, wipeDeadlineFailure);
    if (!current.ok) {
      return current;
    }
    if (current.state !== 'stopped') {
      return fail('COMMAND_FAILED', 'wipe emulator', null, '', `AVD ${input.avdName} must be stopped before wiping.`);
    }
    const leaseOptions = remainingProbeOptions(dependencies, deadline);
    if (!leaseOptions?.timeoutMs) {
      return wipeDeadlineFailure(input.avdName);
    }
    const acquired = await dependencies.acquireExclusiveAvdLease(avd.avd.path, leaseOptions.timeoutMs);
    if (!acquired.ok) {
      if (!remainingProbeOptions(dependencies, deadline)) {
        return wipeDeadlineFailure(input.avdName);
      }
      return acquired;
    }

    try {
      if (!remainingProbeOptions(dependencies, deadline)) {
        return wipeDeadlineFailure(input.avdName);
      }
      if (!(await acquired.lease.isHeld())) {
        return fail('COMMAND_FAILED', 'wipe emulator', null, '', 'The exclusive AVD lease was lost before destructive work began.');
      }
      const lockedStatus = await getResolvedEmulatorStatus(
        avd.avd,
        dependencies,
        deadline,
        undefined,
        wipeDeadlineFailure
      );
      if (!lockedStatus.ok) {
        return lockedStatus;
      }
      if (lockedStatus.state !== 'stopped') {
        return fail('COMMAND_FAILED', 'wipe emulator', null, '', `AVD ${input.avdName} became ${lockedStatus.state} before wiping.`);
      }
      if (!remainingProbeOptions(dependencies, deadline)) {
        return wipeDeadlineFailure(input.avdName);
      }
      if (!(await acquired.lease.isHeld())) {
        return fail('COMMAND_FAILED', 'wipe emulator', null, '', 'The exclusive AVD lease was lost before destructive work began.');
      }
      const reset = await dependencies.resetAvdData(input.avdName, acquired.lease, {
        deadline,
        now: dependencies.now
      });
      if (!reset.ok) {
        return reset;
      }
      if (!(await acquired.lease.isHeld())) {
        return fail('COMMAND_FAILED', 'wipe emulator', null, '', 'The exclusive AVD lease was lost during data reset.');
      }
    } finally {
      await acquired.lease.release();
    }

    if (!remainingProbeOptions(dependencies, deadline)) {
      return wipeDeadlineFailure(input.avdName);
    }
    return await startAndWait(input, avd.avd, dependencies, deadline);
  });
}

export async function resetEmulatorSessionsForTests(): Promise<void> {
  for (const owned of ownedEmulators.values()) {
    owned.child.kill('SIGTERM');
  }
  ownedEmulators.clear();
  avdMutationTails.clear();
}
