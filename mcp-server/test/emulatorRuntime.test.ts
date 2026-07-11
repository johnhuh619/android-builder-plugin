import { createConnection } from 'node:net';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acquireExclusiveAvdLease,
  openConsolePortReporter,
  resetAvdData,
  windowsLeaseInvocation
} from '../src/android/emulatorRuntime.js';

const temporaryRoots: string[] = [];
const NO_DEADLINE = { deadline: Number.POSITIVE_INFINITY, now: () => 0 };

async function temporaryDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'androidbuildmcp-emulator-runtime-'));
  temporaryRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('emulator console reporting', () => {
  it('binds an emulator-reported console port to one exact adb serial', async () => {
    const opened = await openConsolePortReporter(1_000);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const port = Number(opened.reporter.reportArgument.match(/^tcp:(\d+),max=1$/)?.[1]);
    expect(port).toBeGreaterThan(0);
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.end('5556');

    await expect(opened.reporter.reportedDevice).resolves.toEqual({
      ok: true,
      consolePort: 5556,
      deviceId: 'emulator-5556'
    });
    await opened.reporter.close();
  });

  it('fails closed for a malformed console-port report', async () => {
    const opened = await openConsolePortReporter(1_000);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const port = Number(opened.reporter.reportArgument.match(/^tcp:(\d+),max=1$/)?.[1]);
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.end('not-a-port');

    await expect(opened.reporter.reportedDevice).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('malformed')
    });
    await opened.reporter.close();
  });

  it('keeps a numeric console-port prefix pending until the reporting peer closes', async () => {
    const opened = await openConsolePortReporter(1_000);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const port = Number(opened.reporter.reportArgument.match(/^tcp:(\d+),max=1$/)?.[1]);
    const socket = createConnection({ host: '127.0.0.1', port });

    try {
      socket.write('5556');
      const report = await Promise.race([
        opened.reporter.reportedDevice,
        new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 50))
      ]);
      expect(report).toBe('pending');
      socket.end();
      await expect(opened.reporter.reportedDevice).resolves.toEqual({
        ok: true,
        consolePort: 5556,
        deviceId: 'emulator-5556'
      });
    } finally {
      socket.destroy();
      await opened.reporter.close();
    }
  });

  it('rejects a fragmented console-port report that becomes malformed before close', async () => {
    const opened = await openConsolePortReporter(1_000);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const port = Number(opened.reporter.reportArgument.match(/^tcp:(\d+),max=1$/)?.[1]);
    const socket = createConnection({ host: '127.0.0.1', port });

    try {
      socket.write('5556');
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
      socket.end('0');
      await expect(opened.reporter.reportedDevice).resolves.toMatchObject({
        ok: false,
        classification: 'EMULATOR_BOOT_FAILED',
        stderrTail: expect.stringContaining('malformed')
      });
    } finally {
      socket.destroy();
      await opened.reporter.close();
    }
  });

  it('times out a console reporter that receives no connection', async () => {
    const opened = await openConsolePortReporter(10);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    await expect(opened.reporter.reportedDevice).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('Timed out')
    });
    await opened.reporter.close();
  });
});

describe('AVD data reset', () => {
  it('binds the Windows lease helper to an absolute AVD path through its environment', () => {
    const avdPath = 'C:\\Users\\tester\\.android\\avd\\Pixel_API_35.avd';

    const invocation = windowsLeaseInvocation(avdPath, { Path: 'C:\\Windows\\System32' });

    expect(invocation.file).toBe('powershell.exe');
    expect(invocation.args).toContain('-Command');
    expect(invocation.args).not.toContain(avdPath);
    expect(invocation.options.env).toMatchObject({
      Path: 'C:\\Windows\\System32',
      ANDROIDBUILD_AVD_LEASE_PATH: avdPath
    });
  });

  it('requires a held exclusive lease before removing any data', async () => {
    const avdPath = await temporaryDirectory();
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');

    await expect(resetAvdData('Pixel_API_35', undefined as never, NO_DEADLINE)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('lease')
    });
    await expect(readFile(join(avdPath, 'userdata-qemu.img'), 'utf8')).resolves.toBe('userdata');
  });

  it('does not begin destructive work after the operation deadline', async () => {
    const avdPath = await temporaryDirectory();
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');
    const lease = { avdPath, isHeld: async () => true, release: async () => undefined };

    await expect(
      resetAvdData('Pixel_API_35', lease, { deadline: 10, now: () => 11 })
    ).resolves.toMatchObject({ ok: false, classification: 'COMMAND_TIMEOUT' });
    await expect(readFile(join(avdPath, 'userdata-qemu.img'), 'utf8')).resolves.toBe('userdata');
  });

  it('rejects a lease whose AVD identity does not match config.ini', async () => {
    const avdPath = await temporaryDirectory();
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Other_API_35\n');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');
    const lease = { avdPath, isHeld: async () => true, release: async () => undefined };

    await expect(resetAvdData('Pixel_API_35', lease, NO_DEADLINE)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('AvdId')
    });
    await expect(readFile(join(avdPath, 'userdata-qemu.img'), 'utf8')).resolves.toBe('userdata');
  });

  it('quarantines a moved target instead of deleting it if the lease is then lost', async () => {
    const root = await temporaryDirectory();
    const avdPath = join(root, 'Pixel_API_35.avd');
    await mkdir(avdPath);
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');
    await writeFile(join(avdPath, 'cache.img'), 'cache');
    let checks = 0;
    const lease = {
      avdPath,
      isHeld: async () => {
        checks += 1;
        return checks < 3;
      },
      release: async () => undefined
    };

    await expect(resetAvdData('Pixel_API_35', lease, NO_DEADLINE)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('lease')
    });
    await expect(readFile(join(avdPath, 'cache.img'), 'utf8')).resolves.toBe('cache');
    const quarantine = (await readdir(root)).find((name) => name.startsWith('.Pixel_API_35.avd.codex-wipe-'));
    expect(quarantine).toBeDefined();
    await expect(readFile(join(root, quarantine!, 'userdata-qemu.img'), 'utf8')).resolves.toBe('userdata');
  });

  it('preserves a one-target quarantine when the lease is lost after the final rename', async () => {
    const root = await temporaryDirectory();
    const avdPath = join(root, 'Pixel_API_35.avd');
    await mkdir(avdPath);
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');
    let checks = 0;
    const lease = {
      avdPath,
      isHeld: async () => {
        checks += 1;
        return checks <= 2;
      },
      release: async () => undefined
    };

    await expect(resetAvdData('Pixel_API_35', lease, NO_DEADLINE)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('Quarantined data was preserved')
    });
    const quarantine = (await readdir(root)).find((name) => name.startsWith('.Pixel_API_35.avd.codex-wipe-'));
    expect(quarantine).toBeDefined();
    await expect(readFile(join(root, quarantine!, 'userdata-qemu.img'), 'utf8')).resolves.toBe('userdata');
  });

  it('preserves quarantine instead of restoring into a replacement AVD directory', async () => {
    const root = await temporaryDirectory();
    const avdPath = join(root, 'Pixel_API_35.avd');
    const displacedPath = join(root, 'displaced.avd');
    await mkdir(avdPath);
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');
    await writeFile(join(avdPath, 'cache.img'), 'cache');
    let checks = 0;
    const lease = {
      avdPath,
      isHeld: async () => {
        checks += 1;
        if (checks === 3) {
          await rename(avdPath, displacedPath);
          await mkdir(avdPath);
        }
        return true;
      },
      release: async () => undefined
    };

    await expect(resetAvdData('Pixel_API_35', lease, NO_DEADLINE)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('changed identity')
    });
    await expect(access(join(avdPath, 'userdata-qemu.img'))).rejects.toThrow();
    const quarantine = (await readdir(root)).find((name) => name.startsWith('.Pixel_API_35.avd.codex-wipe-'));
    expect(quarantine).toBeDefined();
    await expect(readFile(join(root, quarantine!, 'userdata-qemu.img'), 'utf8')).resolves.toBe('userdata');
  });

  it.runIf(process.platform !== 'win32')('holds Android-compatible exclusive locks until release', async () => {
    const avdPath = await temporaryDirectory();
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'hardware-qemu.ini'), 'hw.cpu.ncore=4\n');
    await writeFile(join(avdPath, 'multiinstance.lock'), '');

    const first = await acquireExclusiveAvdLease(avdPath, 1_000);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await expect(access(join(avdPath, 'hardware-qemu.ini.lock'))).resolves.toBeUndefined();

    await expect(acquireExclusiveAvdLease(avdPath, 100)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('exclusive AVD lease')
    });

    await first.lease.release();
    await expect(access(join(avdPath, 'hardware-qemu.ini.lock'))).rejects.toThrow();
    const reacquired = await acquireExclusiveAvdLease(avdPath, 1_000);
    expect(reacquired.ok).toBe(true);
    if (reacquired.ok) await reacquired.lease.release();
  });

  it.runIf(process.platform === 'win32')('binds Windows lease locks to the requested AVD and releases them', async () => {
    const avdPath = await temporaryDirectory();
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'hardware-qemu.ini'), 'hw.cpu.ncore=4\n');
    await writeFile(join(avdPath, 'multiinstance.lock'), '');

    const first = await acquireExclusiveAvdLease(avdPath, 1_000);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    await expect(access(join(avdPath, 'snapshot.lock.lock'))).resolves.toBeUndefined();
    await expect(access(join(avdPath, 'hardware-qemu.ini.lock'))).resolves.toBeUndefined();

    await expect(acquireExclusiveAvdLease(avdPath, 100)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('exclusive AVD lease')
    });

    await first.lease.release();
    await expect(access(join(avdPath, 'snapshot.lock.lock'))).rejects.toThrow();
    await expect(access(join(avdPath, 'hardware-qemu.ini.lock'))).rejects.toThrow();
  });

  it.runIf(process.platform !== 'win32')('refuses deletion after a held lock path loses identity', async () => {
    const avdPath = await temporaryDirectory();
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'hardware-qemu.ini'), 'hw.cpu.ncore=4\n');
    await writeFile(join(avdPath, 'multiinstance.lock'), '');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');
    const acquired = await acquireExclusiveAvdLease(avdPath, 1_000);
    expect(acquired.ok).toBe(true);
    if (!acquired.ok) return;

    await unlink(join(avdPath, 'hardware-qemu.ini.lock'));
    await expect(acquired.lease.isHeld()).resolves.toBe(false);
    await expect(resetAvdData('Pixel_API_35', acquired.lease, NO_DEADLINE)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('lease')
    });
    await expect(readFile(join(avdPath, 'userdata-qemu.img'), 'utf8')).resolves.toBe('userdata');
    await acquired.lease.release();
  });

  it('removes only the official wipe allowlist while preserving config and lock coordination', async () => {
    const avdPath = await temporaryDirectory();
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'userdata-qemu.img'), 'userdata');
    await writeFile(join(avdPath, 'cache.img.qcow2'), 'cache');
    await mkdir(join(avdPath, 'snapshots'));
    await writeFile(join(avdPath, 'snapshots', 'boot'), 'snapshot');
    await writeFile(join(avdPath, 'multiinstance.lock'), '');
    await writeFile(join(avdPath, 'keep.me'), 'keep');

    await expect(resetAvdData('Pixel_API_35', { avdPath, isHeld: async () => true, release: async () => undefined }, NO_DEADLINE)).resolves.toMatchObject({
      ok: true,
      removed: expect.arrayContaining(['cache.img.qcow2', 'snapshots', 'userdata-qemu.img'])
    });
    await expect(access(join(avdPath, 'userdata-qemu.img'))).rejects.toThrow();
    await expect(access(join(avdPath, 'cache.img.qcow2'))).rejects.toThrow();
    await expect(access(join(avdPath, 'snapshots'))).rejects.toThrow();
    await expect(readFile(join(avdPath, 'config.ini'), 'utf8')).resolves.toContain('AvdId=');
    await expect(access(join(avdPath, 'multiinstance.lock'))).resolves.toBeUndefined();
    await expect(readFile(join(avdPath, 'keep.me'), 'utf8')).resolves.toBe('keep');
  });

  it('rejects every deletion when an allowlisted target is a symlink', async () => {
    const root = await temporaryDirectory();
    const avdPath = join(root, 'Pixel_API_35.avd');
    await mkdir(avdPath);
    await writeFile(join(avdPath, 'config.ini'), 'AvdId=Pixel_API_35\n');
    await writeFile(join(avdPath, 'cache.img'), 'cache');
    const external = join(root, 'external.img');
    await writeFile(external, 'external');
    await symlink(external, join(avdPath, 'userdata-qemu.img'));

    await expect(resetAvdData('Pixel_API_35', { avdPath, isHeld: async () => true, release: async () => undefined }, NO_DEADLINE)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('symbolic link')
    });
    await expect(readFile(external, 'utf8')).resolves.toBe('external');
    await expect(readFile(join(avdPath, 'cache.img'), 'utf8')).resolves.toBe('cache');
  });
});
