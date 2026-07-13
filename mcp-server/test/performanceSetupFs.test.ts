import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createPerformanceSetupDirectory,
  discardPerformanceSetupStage,
  promotePerformanceSetupStage,
  snapshotPerformanceSetupPath,
  stagePerformanceSetupFile
} from '../src/project/performanceSetupFs.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-setup-fs-'));
  temporaryDirectories.push(directory);
  return directory;
}

describe('performance setup filesystem transaction primitives', () => {
  it('stages an existing-file replacement without changing it, then atomically promotes only the matching snapshot', () => {
    const root = temporaryDirectory();
    const path = join(root, 'build.gradle.kts');
    writeFileSync(path, 'before\n');
    const snapshot = snapshotPerformanceSetupPath(root, path);

    const stage = stagePerformanceSetupFile({ root, path, expected: snapshot, contents: 'after\n' });

    expect(readFileSync(path, 'utf8')).toBe('before\n');
    const promoted = promotePerformanceSetupStage({ root, stage });
    expect(readFileSync(path, 'utf8')).toBe('after\n');
    expect(promoted.after.exists).toBe(true);
    expect(promoted.after.sha256).toBe(snapshotPerformanceSetupPath(root, path).sha256);
  });

  it('uses exclusive staging and leaves a concurrently changed target untouched', () => {
    const root = temporaryDirectory();
    const path = join(root, 'build.gradle.kts');
    writeFileSync(path, 'before\n');
    const snapshot = snapshotPerformanceSetupPath(root, path);
    const stage = stagePerformanceSetupFile({ root, path, expected: snapshot, contents: 'after\n' });
    writeFileSync(path, 'concurrent\n');

    expect(() => promotePerformanceSetupStage({ root, stage })).toThrow(/snapshot|stale|identity/i);
    expect(readFileSync(path, 'utf8')).toBe('concurrent\n');
    discardPerformanceSetupStage({ root, stage });
  });

  it('creates only missing owned directories and refuses an existing directory or path-kind collision', () => {
    const root = temporaryDirectory();
    const parent = snapshotPerformanceSetupPath(root, root);
    const path = join(root, 'performance-benchmark');

    const created = createPerformanceSetupDirectory({ root, path, expectedParent: parent });

    expect(lstatSync(path).isDirectory()).toBe(true);
    expect(created.path).toBe(path);
    expect(() => createPerformanceSetupDirectory({ root, path, expectedParent: parent })).toThrow(/exists|collision/i);
  });

  it.runIf(process.platform !== 'win32')('rejects a symlinked final target and never follows it while staging or promoting', () => {
    const root = temporaryDirectory();
    const outside = temporaryDirectory();
    const external = join(outside, 'external.gradle.kts');
    const path = join(root, 'build.gradle.kts');
    writeFileSync(external, 'external');
    symlinkSync(external, path);
    expect(() => snapshotPerformanceSetupPath(root, path)).toThrow(/symlink/i);
    expect(readFileSync(external, 'utf8')).toBe('external');
  });

  it.runIf(process.platform !== 'win32')('rejects a symlinked parent directory before any child write', () => {
    const root = temporaryDirectory();
    const outside = temporaryDirectory();
    const parent = snapshotPerformanceSetupPath(root, root);
    const path = join(root, 'performance-benchmark');
    symlinkSync(outside, path);

    expect(() => createPerformanceSetupDirectory({ root, path, expectedParent: parent })).toThrow(/symlink/i);
    expect(existsSync(join(outside, 'missing'))).toBe(false);
  });
});
