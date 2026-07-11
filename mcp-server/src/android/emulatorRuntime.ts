import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process';
import { createServer, type Server, type Socket } from 'node:net';
import { existsSync } from 'node:fs';
import { link, lstat, mkdtemp, open, readFile, realpath, rename, rm, rmdir, unlink } from 'node:fs/promises';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { fail, ok, type Failure, type Success } from '../shared/result.js';

type LockHelperSpawnOptions = Pick<SpawnOptions, 'env'>;

export interface EmulatorConsoleReporter {
  reportArgument: string;
  reportedDevice: Promise<Success<{ consolePort: number; deviceId: string }> | Failure>;
  close(): Promise<void>;
}

const MAX_CONSOLE_REPORT_BYTES = 32;
const MIN_EMULATOR_CONSOLE_PORT = 5_554;
const MAX_EMULATOR_CONSOLE_PORT = 5_682;
const WINDOWS_LEASE_AVD_PATH_ENV = 'ANDROIDBUILD_AVD_LEASE_PATH';

function consoleReportFailure(detail: string): Failure {
  return fail('EMULATOR_BOOT_FAILED', 'receive emulator console port', null, '', detail);
}

function closeServer(server: Server): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolveClose) => server.close(() => resolveClose()));
}

export async function openConsolePortReporter(
  timeoutMs: number
): Promise<Success<{ reporter: EmulatorConsoleReporter }> | Failure> {
  const sockets = new Set<Socket>();
  let settleReport: (result: Success<{ consolePort: number; deviceId: string }> | Failure) => void = () => undefined;
  let reportSettled = false;
  let timer: NodeJS.Timeout | undefined;
  const reportedDevice = new Promise<Success<{ consolePort: number; deviceId: string }> | Failure>((resolveReport) => {
    settleReport = resolveReport;
  });

  const server = createServer((socket) => {
    sockets.add(socket);
    void closeServer(server);
    let contents = '';

    socket.setEncoding('ascii');
    socket.on('data', (chunk: string) => {
      contents += chunk;
      if (Buffer.byteLength(contents, 'ascii') > MAX_CONSOLE_REPORT_BYTES) {
        finish(consoleReportFailure('The emulator console-port report exceeded the bounded protocol size.'));
        socket.destroy();
        return;
      }

    });
    socket.once('error', (error) => finish(consoleReportFailure(`Console-port reporting failed: ${error.message}`)));
    socket.once('close', () => {
      sockets.delete(socket);
      if (reportSettled) {
        return;
      }

      const value = contents.trim();
      const consolePort = /^\d+$/.test(value) ? Number(value) : Number.NaN;
      if (
        !Number.isSafeInteger(consolePort) ||
        consolePort < MIN_EMULATOR_CONSOLE_PORT ||
        consolePort > MAX_EMULATOR_CONSOLE_PORT ||
        consolePort % 2 !== 0
      ) {
        finish(consoleReportFailure(`The emulator returned a malformed console-port report: ${JSON.stringify(value)}.`));
        return;
      }

      finish(ok({ consolePort, deviceId: `emulator-${consolePort}` }));
    });
  });

  const finish = (result: Success<{ consolePort: number; deviceId: string }> | Failure): void => {
    if (reportSettled) {
      return;
    }
    reportSettled = true;
    if (timer) {
      clearTimeout(timer);
    }
    settleReport(result);
  };

  const listening = await new Promise<Success<{ port: number }> | Failure>((resolveListen) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      resolveListen(consoleReportFailure(`Unable to open a loopback console-port reporter: ${error.message}`));
    };
    const onListening = (): void => {
      server.off('error', onError);
      const address = server.address();
      if (!address || typeof address === 'string') {
        resolveListen(consoleReportFailure('The loopback console-port reporter did not expose a TCP port.'));
        return;
      }
      resolveListen(ok({ port: address.port }));
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '127.0.0.1');
  });

  if (!listening.ok) {
    for (const socket of sockets) socket.destroy();
    await closeServer(server);
    return listening;
  }
  server.on('error', (error) => finish(consoleReportFailure(`Console-port reporter failed: ${error.message}`)));

  const boundedTimeoutMs = Math.max(1, Math.floor(timeoutMs));
  timer = setTimeout(
    () => finish(consoleReportFailure(`Timed out after ${boundedTimeoutMs} ms waiting for the emulator console port.`)),
    boundedTimeoutMs
  );
  const maxSeconds = Math.max(1, Math.ceil(boundedTimeoutMs / 1_000));

  return ok({
    reporter: {
      reportArgument: `tcp:${listening.port},max=${maxSeconds}`,
      reportedDevice,
      close: async () => {
        finish(consoleReportFailure('The console-port reporter closed before receiving a valid report.'));
        for (const socket of sockets) socket.destroy();
        await closeServer(server);
      }
    }
  });
}

// Mirrors the emulator launcher's wipe list, except for its live coordination file.
export const AVD_WIPE_TARGETS = [
  'system.img.qcow2',
  'vendor.img.qcow2',
  'userdata-qemu.img',
  'userdata-qemu.img.qcow2',
  'userdata.img',
  'userdata.img.qcow2',
  'cache.img',
  'cache.img.qcow2',
  'version_num.cache',
  'bootcompleted.ini',
  'sdcard.img.qcow2',
  'encryptionkey.img',
  'encryptionkey.img.qcow2',
  'hardware-qemu.ini',
  'emulator-user.ini',
  'quickbootChoice.ini',
  'emu-launch-params.txt',
  'initrd',
  'AVD.conf',
  'read-snapshot.txt',
  'default.dtb',
  'data',
  'modem_simulator',
  'snapshots',
  'tmpAdbCmds'
] as const;

interface PathIdentity {
  dev: bigint;
  ino: bigint;
  directory: boolean;
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
}

function wipeFailure(detail: string): Failure {
  return fail('COMMAND_FAILED', 'wipe emulator data', null, '', detail);
}

function leaseFailure(detail: string): Failure {
  return fail('COMMAND_FAILED', 'acquire exclusive AVD lease', null, '', detail, [
    'Close every Android Studio and command-line emulator using this AVD, then retry.',
    'Verify that Python 3 is installed on macOS/Linux or Windows PowerShell is available.'
  ]);
}

async function directoryIdentity(path: string): Promise<PathIdentity | Failure> {
  try {
    const stats = await lstat(path, { bigint: true });
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      return wipeFailure(`The AVD data path must be a real directory, not a symbolic link or special file: ${path}`);
    }
    return { dev: stats.dev, ino: stats.ino, directory: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return wipeFailure(`Unable to inspect the AVD data path ${path}: ${message}`);
  }
}

function sameIdentity(left: PathIdentity, right: PathIdentity): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.directory === right.directory;
}

interface HeldLock {
  isHeld(): Promise<boolean>;
  release(): Promise<void>;
}

export interface AvdExclusiveLease extends HeldLock {
  avdPath: string;
}

export interface OperationDeadline {
  deadline: number;
  now(): number;
}

const POSIX_FLOCK_SCRIPT = [
  'import fcntl, sys',
  'stream = open(sys.argv[1], "a+b", buffering=0)',
  'try:',
  '    fcntl.flock(stream.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)',
  'except OSError:',
  '    print("BUSY", flush=True)',
  '    sys.exit(3)',
  'print("LOCKED", flush=True)',
  'sys.stdin.buffer.read()',
  'fcntl.flock(stream.fileno(), fcntl.LOCK_UN)',
  'stream.close()'
].join('\n');

// Windows exclusivity comes from the PID file handle's FileShare.Read mode, matching emulator filelock.cpp.
const WINDOWS_LEASE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  `$avd = [System.Environment]::GetEnvironmentVariable('${WINDOWS_LEASE_AVD_PATH_ENV}')`,
  'if ([string]::IsNullOrWhiteSpace($avd) -or -not [System.IO.Path]::IsPathRooted($avd)) {',
  `  throw "${WINDOWS_LEASE_AVD_PATH_ENV} must contain an absolute AVD path."`,
  '}',
  '$avd = [System.IO.Path]::GetFullPath($avd)',
  '$streams = New-Object System.Collections.Generic.List[System.IDisposable]',
  '$ownedDirs = New-Object System.Collections.Generic.List[string]',
  'try {',
  "  foreach ($baseName in @('snapshot.lock', 'hardware-qemu.ini')) {",
  '    $lockDir = [System.IO.Path]::Combine($avd, $baseName + ".lock")',
  '    [System.IO.Directory]::CreateDirectory($lockDir) | Out-Null',
  '    $pidPath = [System.IO.Path]::Combine($lockDir, "pid")',
  '    $stream = [System.IO.File]::Open($pidPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::Read)',
  '    $streams.Add($stream)',
  '    $ownedDirs.Add($lockDir)',
  '    $stream.SetLength(0)',
  '    $bytes = [System.Text.Encoding]::ASCII.GetBytes([string]$PID)',
  '    $stream.Write($bytes, 0, $bytes.Length)',
  '    $stream.Flush()',
  '  }',
  '  $multiPath = [System.IO.Path]::Combine($avd, "multiinstance.lock")',
  '  $multi = [System.IO.File]::Open($multiPath, [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)',
  '  $streams.Add($multi)',
  '  [Console]::Out.WriteLine("LOCKED")',
  '  [Console]::Out.Flush()',
  '  [Console]::In.ReadToEnd() | Out-Null',
  '} catch {',
  '  [Console]::Out.WriteLine("BUSY")',
  '  [Console]::Out.Flush()',
  '  exit 3',
  '} finally {',
  '  for ($i = $streams.Count - 1; $i -ge 0; $i--) { $streams[$i].Dispose() }',
  '  for ($i = $ownedDirs.Count - 1; $i -ge 0; $i--) {',
  '    $pidPath = [System.IO.Path]::Combine($ownedDirs[$i], "pid")',
  '    [System.IO.File]::Delete($pidPath)',
  '    [System.IO.Directory]::Delete($ownedDirs[$i], $false)',
  '  }',
  '}'
].join('\n');

export function windowsLeaseInvocation(
  avdPath: string,
  environment: NodeJS.ProcessEnv = process.env
): { file: string; args: string[]; options: LockHelperSpawnOptions } {
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_LEASE_SCRIPT],
    options: {
      env: { ...environment, [WINDOWS_LEASE_AVD_PATH_ENV]: avdPath }
    }
  };
}

function isProcessClosed(child: ChildProcessWithoutNullStreams): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function resolvePythonExecutable(): string | null {
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python'];
  const pathCandidates = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .flatMap((directory) => names.map((name) => join(directory, name)));
  const candidates = [
    process.env.PYTHON,
    ...pathCandidates,
    '/usr/bin/python3',
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3'
  ].filter((path): path is string => Boolean(path));
  return candidates.find((path) => existsSync(path)) ?? null;
}

async function releaseHelper(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (isProcessClosed(child)) {
    return;
  }

  const closed = new Promise<void>((resolveClose) => child.once('close', () => resolveClose()));
  child.stdin.end();
  const timedOut = await Promise.race([
    closed.then(() => false),
    new Promise<true>((resolveTimeout) => setTimeout(() => resolveTimeout(true), 2_000))
  ]);
  if (timedOut && !isProcessClosed(child)) {
    child.kill('SIGTERM');
    const stillRunning = await Promise.race([
      closed.then(() => false),
      new Promise<true>((resolveTimeout) => setTimeout(() => resolveTimeout(true), 1_000))
    ]);
    if (stillRunning && !isProcessClosed(child)) {
      child.kill('SIGKILL');
      await Promise.race([
        closed,
        new Promise<void>((resolveTimeout) => setTimeout(resolveTimeout, 1_000))
      ]);
    }
  }
}

async function startLockHelper(
  file: string,
  args: string[],
  timeoutMs: number,
  options: LockHelperSpawnOptions = {}
): Promise<Success<{ lock: HeldLock }> | Failure> {
  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(file, args, { shell: false, windowsHide: true, stdio: 'pipe', ...options });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return leaseFailure(`Unable to start the AVD lock helper: ${message}`);
  }

  let stdout = '';
  let stderr = '';
  child.stdin.on('error', () => undefined);
  const ready = await new Promise<boolean>((resolveReady) => {
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveReady(value);
    };
    const timer = setTimeout(() => finish(false), Math.max(1, timeoutMs));

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout = (stdout + chunk).slice(-4_000);
      if (stdout.split(/\r?\n/).some((line) => line.trim() === 'LOCKED')) {
        finish(true);
      } else if (stdout.split(/\r?\n/).some((line) => line.trim() === 'BUSY')) {
        finish(false);
      }
    });
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-4_000);
    });
    child.once('error', () => finish(false));
    child.once('close', () => finish(false));
  });

  if (!ready || isProcessClosed(child)) {
    await releaseHelper(child);
    const detail = stderr.trim() || stdout.trim() || 'The AVD is already in use or the lock helper timed out.';
    return leaseFailure(`Unable to acquire an exclusive AVD lease: ${detail}`);
  }

  let released = false;
  return ok({
    lock: {
      isHeld: async () => !released && !isProcessClosed(child),
      release: async () => {
        if (released) return;
        released = true;
        await releaseHelper(child);
      }
    }
  });
}

async function acquirePosixFileLock(basePath: string): Promise<Success<{ lock: HeldLock }> | Failure> {
  const tempPath = `${basePath}.tmp-${process.pid}-${randomUUID()}`;
  const lockPath = `${basePath}.lock`;
  let tempCreated = false;

  try {
    const temp = await open(tempPath, 'wx', 0o600);
    tempCreated = true;
    let identity: Awaited<ReturnType<typeof temp.stat>>;
    try {
      await temp.writeFile(`${process.pid}\0`, 'ascii');
      identity = await temp.stat({ bigint: true });
    } finally {
      await temp.close();
    }
    await link(tempPath, lockPath);
    await unlink(tempPath);
    tempCreated = false;
    let released = false;

    return ok({
      lock: {
        isHeld: async () => {
          if (released) return false;
          try {
            const current = await lstat(lockPath, { bigint: true });
            return current.dev === identity.dev && current.ino === identity.ino;
          } catch {
            return false;
          }
        },
        release: async () => {
          if (released) return;
          released = true;
          try {
            const current = await lstat(lockPath, { bigint: true });
            if (current.dev === identity.dev && current.ino === identity.ino) {
              await unlink(lockPath);
            }
          } catch {
            // Preserve a replacement lock and tolerate an already-cleaned stale lock.
          }
        }
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return leaseFailure(`Unable to acquire an exclusive AVD lease at ${lockPath}: ${message}`);
  } finally {
    if (tempCreated) {
      await unlink(tempPath).catch(() => undefined);
    }
  }
}

async function acquirePosixLease(avdPath: string, timeoutMs: number): Promise<Success<{ locks: HeldLock[] }> | Failure> {
  const locks: HeldLock[] = [];
  const releaseAll = async (): Promise<void> => {
    for (const lock of [...locks].reverse()) await lock.release();
  };

  for (const baseName of ['snapshot.lock', 'hardware-qemu.ini']) {
    const acquired = await acquirePosixFileLock(join(avdPath, baseName));
    if (!acquired.ok) {
      await releaseAll();
      return acquired;
    }
    locks.push(acquired.lock);
  }

  const python = resolvePythonExecutable();
  if (!python) {
    await releaseAll();
    return leaseFailure('Unable to acquire an exclusive AVD lease because Python 3 was not found for flock support.');
  }
  const shareLock = await startLockHelper(
    python,
    ['-u', '-c', POSIX_FLOCK_SCRIPT, join(avdPath, 'multiinstance.lock')],
    timeoutMs
  );
  if (!shareLock.ok) {
    await releaseAll();
    return shareLock;
  }
  locks.push(shareLock.lock);
  return ok({ locks });
}

export async function acquireExclusiveAvdLease(
  avdPath: string,
  timeoutMs: number
): Promise<Success<{ lease: AvdExclusiveLease }> | Failure> {
  if (!isAbsolute(avdPath)) {
    return leaseFailure(`The AVD path must be absolute: ${avdPath}`);
  }
  const root = await directoryIdentity(avdPath);
  if ('ok' in root) {
    return leaseFailure(`Unable to acquire an exclusive AVD lease: ${root.stderrTail}`);
  }

  let canonicalPath: string;
  try {
    canonicalPath = await realpath(avdPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return leaseFailure(`Unable to resolve the AVD path ${avdPath}: ${message}`);
  }

  const acquired = process.platform === 'win32'
    ? await (() => {
        const invocation = windowsLeaseInvocation(canonicalPath);
        return startLockHelper(invocation.file, invocation.args, timeoutMs, invocation.options);
      })().then((result) => result.ok ? ok({ locks: [result.lock] }) : result)
    : await acquirePosixLease(canonicalPath, timeoutMs);
  if (!acquired.ok) {
    return acquired;
  }

  let released = false;
  return ok({
    lease: {
      avdPath: canonicalPath,
      isHeld: async () => {
        if (released) return false;
        const held = await Promise.all(acquired.locks.map((lock) => lock.isHeld()));
        return held.every(Boolean);
      },
      release: async () => {
        if (released) return;
        released = true;
        for (const lock of [...acquired.locks].reverse()) await lock.release();
      }
    }
  });
}

export async function resetAvdData(
  avdName: string,
  lease: AvdExclusiveLease,
  operation: OperationDeadline
): Promise<Success<{ avdPath: string; removed: string[] }> | Failure> {
  const timedOut = (): boolean => operation.now() >= operation.deadline;
  const timeoutFailure = (detail: string): Failure =>
    fail('COMMAND_TIMEOUT', 'wipe emulator data', null, '', detail);
  if (timedOut()) {
    return timeoutFailure('The wipe deadline expired before destructive work began.');
  }
  if (!lease || !(await lease.isHeld())) {
    return wipeFailure('The exclusive AVD lease is not held; no data was removed.');
  }
  const avdPath = lease.avdPath;
  if (!isAbsolute(avdPath)) {
    return wipeFailure(`The AVD data path must be absolute: ${avdPath}`);
  }

  const rootIdentity = await directoryIdentity(avdPath);
  if ('ok' in rootIdentity) {
    return rootIdentity;
  }

  let canonicalPath: string;
  try {
    canonicalPath = await realpath(avdPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return wipeFailure(`Unable to resolve the AVD data path ${avdPath}: ${message}`);
  }
  const configPath = join(canonicalPath, 'config.ini');
  try {
    const config = await lstat(configPath);
    if (config.isSymbolicLink() || !config.isFile()) {
      return wipeFailure(`The AVD config.ini must be a regular file: ${canonicalPath}`);
    }
    const configContents = await readFile(configPath, 'utf8');
    const avdIds = configContents
      .split(/\r?\n/)
      .map((line) => {
        const separator = line.indexOf('=');
        return separator === -1 ? null : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()] as const;
      })
      .filter((entry): entry is readonly [string, string] => entry !== null && entry[0] === 'AvdId')
      .map((entry) => entry[1]);
    if (avdIds.length !== 1 || avdIds[0] !== avdName) {
      return wipeFailure(
        `AVD config.ini AvdId must match the confirmed AVD name ${avdName}; found ${JSON.stringify(avdIds)}.`
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return wipeFailure(`Unable to validate AVD config.ini in ${canonicalPath}: ${message}`);
  }

  const targets = new Map<string, PathIdentity>();
  for (const name of AVD_WIPE_TARGETS) {
    const target = join(canonicalPath, name);
    try {
      const stats = await lstat(target, { bigint: true });
      if (stats.isSymbolicLink()) {
        return wipeFailure(`Refusing to wipe symbolic link target ${target}.`);
      }
      if (!stats.isFile() && !stats.isDirectory()) {
        return wipeFailure(`Refusing to wipe special filesystem target ${target}.`);
      }
      targets.set(name, { dev: stats.dev, ino: stats.ino, directory: stats.isDirectory() });
    } catch (error) {
      if (!isMissing(error)) {
        const message = error instanceof Error ? error.message : String(error);
        return wipeFailure(`Unable to inspect wipe target ${target}: ${message}`);
      }
    }
  }

  if (targets.size === 0) {
    return ok({ avdPath: canonicalPath, removed: [] });
  }
  if (timedOut()) {
    return timeoutFailure('The wipe deadline expired before destructive work began.');
  }

  let quarantinePath: string;
  let quarantineIdentity: PathIdentity;
  try {
    quarantinePath = await mkdtemp(
      join(dirname(canonicalPath), `.${basename(canonicalPath)}.codex-wipe-`)
    );
    const captured = await directoryIdentity(quarantinePath);
    if ('ok' in captured) {
      return captured;
    }
    quarantineIdentity = captured;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return wipeFailure(`Unable to create a private AVD wipe quarantine: ${message}`);
  }

  const moved: string[] = [];
  const rollback = async (): Promise<boolean> => {
    if (!(await lease.isHeld())) return false;
    for (const name of [...moved].reverse()) {
      if (!(await lease.isHeld())) return false;
      const source = join(quarantinePath, name);
      const destination = join(canonicalPath, name);
      try {
        await lstat(destination);
        return false;
      } catch (error) {
        if (!isMissing(error)) return false;
      }
      try {
        const current = await lstat(source, { bigint: true });
        const expected = targets.get(name)!;
        if (
          current.isSymbolicLink() ||
          !sameIdentity(expected, { dev: current.dev, ino: current.ino, directory: current.isDirectory() })
        ) {
          return false;
        }
        await rename(source, destination);
      } catch {
        return false;
      }
    }
    try {
      await rmdir(quarantinePath);
      return true;
    } catch {
      return false;
    }
  };
  const abort = async (detail: string): Promise<Failure> => {
    const restored = await rollback();
    return wipeFailure(restored ? detail : `${detail} Quarantined data was preserved at ${quarantinePath}.`);
  };

  for (const [name, identity] of targets) {
    if (timedOut()) {
      const restored = await rollback();
      return timeoutFailure(
        restored
          ? `The wipe deadline expired before quarantining ${name}.`
          : `The wipe deadline expired before quarantining ${name}. Quarantined data was preserved at ${quarantinePath}.`
      );
    }
    if (!(await lease.isHeld())) {
      return wipeFailure(
        `The exclusive AVD lease was lost before quarantining ${name}. Quarantined data was preserved at ${quarantinePath}.`
      );
    }
    const currentRoot = await directoryIdentity(canonicalPath);
    if ('ok' in currentRoot || !sameIdentity(rootIdentity, currentRoot)) {
      return wipeFailure(
        `The AVD data directory changed identity before quarantining ${name}. Quarantined data was preserved at ${quarantinePath}.`
      );
    }

    const target = join(canonicalPath, name);
    try {
      const current = await lstat(target, { bigint: true });
      const currentIdentity = { dev: current.dev, ino: current.ino, directory: current.isDirectory() };
      if (current.isSymbolicLink() || !sameIdentity(identity, currentIdentity)) {
        return await abort(`Wipe target changed identity before quarantine: ${target}`);
      }
      await rename(target, join(quarantinePath, name));
      moved.push(name);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return await abort(`Unable to quarantine wipe target ${target}: ${message}`);
    }
  }

  const currentQuarantine = await directoryIdentity(quarantinePath);
  if ('ok' in currentQuarantine || !sameIdentity(quarantineIdentity, currentQuarantine)) {
    return wipeFailure(`The private wipe quarantine changed identity: ${quarantinePath}`);
  }
  if (timedOut()) {
    return timeoutFailure(`The wipe deadline expired after data quarantine; old data remains at ${quarantinePath}.`);
  }
  if (!(await lease.isHeld())) {
    return wipeFailure(`The exclusive AVD lease was lost after data quarantine. Quarantined data was preserved at ${quarantinePath}.`);
  }
  try {
    await rm(quarantinePath, { recursive: true, force: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return wipeFailure(`AVD data was quarantined but cleanup failed at ${quarantinePath}: ${message}`);
  }

  return ok({ avdPath: canonicalPath, removed: moved.sort() });
}
