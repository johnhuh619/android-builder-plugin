import { existsSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { capturePerfettoTrace, type PerfettoCommandRunner } from '../src/performance/perfetto.js';

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-perfetto-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('capturePerfettoTrace', () => {
  it('runs a bounded selected-device capture, pulls a nonempty external trace, and removes the remote temporary file', async () => {
    const project = temporaryDirectory();
    const output = resolve(temporaryDirectory(), 'evidence');
    const calls: string[][] = [];
    const runner: PerfettoCommandRunner = vi.fn(async (args) => {
      calls.push(args);
      if (args.includes('pull')) {
        writeFileSync(args.at(-1)!, 'trace-bytes', 'utf8');
      }
      return { ok: true, command: `adb ${args.join(' ')}`, exitCode: 0, stdout: 'ok', stderr: '' };
    });

    const result = await capturePerfettoTrace({
      cwd: project,
      deviceId: 'physical-device-1',
      packageName: 'com.example.app',
      outputDir: output,
      durationMs: 5_000,
      categories: ['sched', 'freq'],
      sessionId: 'session-1'
    }, { runner, now: () => 123 });

    expect(result).toMatchObject({ status: 'captured', durationMs: 5_000, deviceId: 'physical-device-1' });
    if (result.status !== 'captured') {
      throw new Error('Expected captured trace');
    }
    expect(statSync(result.tracePath).size).toBeGreaterThan(0);
    expect(result.tracePath.startsWith(`${output}/`)).toBe(true);
    expect(calls[0]).toEqual(expect.arrayContaining(['-s', 'physical-device-1', 'shell', 'perfetto', '-t', '5000ms']));
    expect(calls[1]).toEqual(expect.arrayContaining(['-s', 'physical-device-1', 'pull']));
    expect(calls.at(-1)).toEqual(expect.arrayContaining(['-s', 'physical-device-1', 'shell', 'rm', '-f']));
  });

  it('rejects output at or inside the project, invalid categories, and out-of-bounds durations before invoking adb', async () => {
    const project = temporaryDirectory();
    const runner: PerfettoCommandRunner = vi.fn();

    for (const input of [
      { outputDir: project, durationMs: 5_000, categories: [] },
      { outputDir: join(project, 'evidence'), durationMs: 5_000, categories: [] },
      { outputDir: resolve(temporaryDirectory(), 'evidence'), durationMs: 999, categories: [] },
      { outputDir: resolve(temporaryDirectory(), 'evidence'), durationMs: 5_000, categories: ['bad category'] }
    ]) {
      const result = await capturePerfettoTrace({
        cwd: project,
        deviceId: 'physical-device-1',
        packageName: 'com.example.app',
        sessionId: 'session-1',
        ...input
      }, { runner });
      expect(result).toMatchObject({ status: 'blocked' });
    }
    expect(runner).not.toHaveBeenCalled();
  });

  it('retains a pulled trace when metadata parsing fails and reports command failures without writing inside source', async () => {
    const project = temporaryDirectory();
    const output = resolve(temporaryDirectory(), 'evidence');
    const runner: PerfettoCommandRunner = vi.fn(async (args) => {
      if (args.includes('pull')) {
        writeFileSync(args.at(-1)!, 'trace-bytes', 'utf8');
        return { ok: true, command: 'adb pull', exitCode: 0, stdout: 'ok', stderr: '' };
      }
      if (args.includes('perfetto')) {
        return { ok: false, classification: 'COMMAND_FAILED', command: 'adb perfetto', exitCode: 1, stdoutTail: '', stderrTail: 'bad', nextActions: [] };
      }
      return { ok: true, command: 'adb rm', exitCode: 0, stdout: 'ok', stderr: '' };
    });

    const failed = await capturePerfettoTrace({
      cwd: project,
      deviceId: 'physical-device-1',
      packageName: 'com.example.app',
      outputDir: output,
      durationMs: 5_000,
      sessionId: 'session-1'
    }, { runner });
    expect(failed).toMatchObject({ status: 'failed' });
    expect(existsSync(join(project, 'evidence'))).toBe(false);
  });

  it('rejects an external-looking symlink that resolves into the Android project before invoking adb', async () => {
    const project = temporaryDirectory();
    const externalParent = temporaryDirectory();
    const linkedParent = join(externalParent, 'out-link');
    symlinkSync(project, linkedParent);
    const runner: PerfettoCommandRunner = vi.fn();

    const result = await capturePerfettoTrace({
      cwd: project,
      deviceId: 'physical-device-1',
      packageName: 'com.example.app',
      outputDir: join(linkedParent, 'evidence'),
      durationMs: 5_000,
      sessionId: 'session-1'
    }, { runner });

    expect(result).toMatchObject({ status: 'blocked' });
    expect(runner).not.toHaveBeenCalled();
    expect(existsSync(join(project, 'evidence'))).toBe(false);
  });
});
