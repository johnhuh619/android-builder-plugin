import { createConnection } from 'node:net';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openConsolePortReporter } from '../src/android/emulatorRuntime.js';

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
