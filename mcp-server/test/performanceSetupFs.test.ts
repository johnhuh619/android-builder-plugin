import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createPerformanceSetupFile,
  createPerformanceSetupDirectory,
  discardPerformanceSetupStage,
  promotePerformanceSetupStage,
  removePerformanceSetupOwnedDirectory,
  removePerformanceSetupOwnedFile,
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

function withDeterministicFinalLeafRace<T>(
  root: string,
  targetName: string,
  replacementPath: string,
  mode: 'rename' | 'unlink' | 'rmdir',
  operation: (sentinelPath: string) => T
): T {
  const preloadPath = join(root, `final-leaf-${mode}-preload.cjs`);
  const sentinelPath = join(root, `final-leaf-${mode}-called.txt`);
  writeFileSync(preloadPath, [
    "const fs = require('node:fs');",
    `const target = ${JSON.stringify(targetName)};`,
    `const replacement = ${JSON.stringify(replacementPath)};`,
    `const sentinel = ${JSON.stringify(sentinelPath)};`,
    `const mode = ${JSON.stringify(mode)};`,
    'const originalRename = fs.renameSync;',
    'const originalUnlink = fs.unlinkSync;',
    'const originalRmdir = fs.rmdirSync;',
    "const mark = () => fs.writeFileSync(sentinel, mode, 'utf8');",
    "if (mode === 'rename') {",
    '  fs.renameSync = (from, to) => {',
    '    if (to === target) { originalRename(replacement, target); mark(); }',
    '    return originalRename(from, to);',
    '  };',
    "} else if (mode === 'unlink') {",
    '  fs.unlinkSync = (path) => {',
    '    if (path === target) { originalRename(replacement, target); mark(); }',
    '    return originalUnlink(path);',
    '  };',
    '} else {',
    '  fs.rmdirSync = (path) => {',
    '    if (path === target) { originalRename(replacement, target); mark(); }',
    '    return originalRmdir(path);',
    '  };',
    '}'
  ].join('\n'), 'utf8');
  const previous = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${previous === undefined ? '' : `${previous} `}--require=${preloadPath}`.trim();
  try {
    return operation(sentinelPath);
  } finally {
    if (previous === undefined) {
      delete process.env.NODE_OPTIONS;
    } else {
      process.env.NODE_OPTIONS = previous;
    }
  }
}

describe('performance setup filesystem transaction primitives', () => {
  it('fails closed for an existing-file promotion before changing its target', () => {
    const root = temporaryDirectory();
    const path = join(root, 'build.gradle.kts');
    writeFileSync(path, 'before\n');
    const snapshot = snapshotPerformanceSetupPath(root, path);

    const stage = stagePerformanceSetupFile({ root, path, expected: snapshot, contents: 'after\n' });

    expect(readFileSync(path, 'utf8')).toBe('before\n');
    expect(() => promotePerformanceSetupStage({ root, stage })).toThrow(/unavailable|conflict|overwrite/i);
    expect(readFileSync(path, 'utf8')).toBe('before\n');
  });

  it('never promotes a staged replacement over a concurrently changed target', () => {
    const root = temporaryDirectory();
    const path = join(root, 'build.gradle.kts');
    writeFileSync(path, 'before\n');
    const snapshot = snapshotPerformanceSetupPath(root, path);
    const stage = stagePerformanceSetupFile({ root, path, expected: snapshot, contents: 'after\n' });
    writeFileSync(path, 'concurrent\n');

    expect(() => promotePerformanceSetupStage({ root, stage })).toThrow(/unavailable|snapshot|stale|identity/i);
    expect(readFileSync(path, 'utf8')).toBe('concurrent\n');
    expect(() => discardPerformanceSetupStage({ root, stage })).toThrow(/unavailable|conditional|delete/i);
  });

  it('uses O_EXCL direct creation for a missing file and never overwrites a collision', () => {
    const root = temporaryDirectory();
    const path = join(root, 'generated.json');
    const parent = snapshotPerformanceSetupPath(root, root);
    const missing = snapshotPerformanceSetupPath(root, path);

    const created = createPerformanceSetupFile({ root, path, expected: missing, expectedParent: parent, contents: '{"owned":true}\n' });

    expect(readFileSync(path, 'utf8')).toBe('{"owned":true}\n');
    expect(created.after.sha256).toBe(snapshotPerformanceSetupPath(root, path).sha256);
    writeFileSync(path, '{"user":"replacement"}\n');
    expect(() => createPerformanceSetupFile({ root, path, expected: missing, expectedParent: parent, contents: '{"owned":false}\n' })).toThrow(/stale|exists|collision/i);
    expect(readFileSync(path, 'utf8')).toBe('{"user":"replacement"}\n');
  });

  it('does not pathname-delete an owned file or directory because no conditional unlink primitive exists', () => {
    const root = temporaryDirectory();
    const parent = snapshotPerformanceSetupPath(root, root);
    const file = join(root, 'owned.txt');
    const directory = join(root, 'owned-directory');
    writeFileSync(file, 'user file\n');
    mkdirSync(directory);
    const fileSnapshot = snapshotPerformanceSetupPath(root, file);
    const directorySnapshot = snapshotPerformanceSetupPath(root, directory);

    expect(() => removePerformanceSetupOwnedFile({ root, path: file, expectedParent: parent, expected: fileSnapshot })).toThrow(/unavailable|conditional|delete/i);
    expect(() => removePerformanceSetupOwnedDirectory({ root, path: directory, expectedParent: parent, expected: directorySnapshot })).toThrow(/unavailable|conditional|delete/i);
    expect(readFileSync(file, 'utf8')).toBe('user file\n');
    expect(lstatSync(directory).isDirectory()).toBe(true);
  });

  it.runIf(process.platform !== 'win32')('never reaches a deterministic check-to-act rename interposer for an existing-file promotion', () => {
    const root = temporaryDirectory();
    const path = join(root, 'build.gradle.kts');
    const replacement = join(root, 'user-replacement.gradle.kts');
    writeFileSync(path, 'plugin-owned before\n');
    writeFileSync(replacement, 'user replacement\n');
    const stage = stagePerformanceSetupFile({
      root,
      path,
      expected: snapshotPerformanceSetupPath(root, path),
      contents: 'plugin-owned after\n'
    });

    withDeterministicFinalLeafRace(root, basename(path), replacement, 'rename', (sentinelPath) => {
      expect(() => promotePerformanceSetupStage({ root, stage })).toThrow(/unavailable|conditional/i);
      expect(existsSync(sentinelPath)).toBe(false);
    });
    expect(readFileSync(path, 'utf8')).toBe('plugin-owned before\n');
    expect(readFileSync(replacement, 'utf8')).toBe('user replacement\n');
  });

  it.runIf(process.platform !== 'win32')('never reaches a deterministic check-to-act unlink interposer for rollback deletion', () => {
    const root = temporaryDirectory();
    const path = join(root, 'owned.txt');
    const replacement = join(root, 'user-replacement.txt');
    writeFileSync(path, 'plugin-owned before\n');
    writeFileSync(replacement, 'user replacement\n');
    const parent = snapshotPerformanceSetupPath(root, root);
    const expected = snapshotPerformanceSetupPath(root, path);

    withDeterministicFinalLeafRace(root, basename(path), replacement, 'unlink', (sentinelPath) => {
      expect(() => removePerformanceSetupOwnedFile({ root, path, expectedParent: parent, expected })).toThrow(/unavailable|conditional/i);
      expect(existsSync(sentinelPath)).toBe(false);
    });
    expect(readFileSync(path, 'utf8')).toBe('plugin-owned before\n');
    expect(readFileSync(replacement, 'utf8')).toBe('user replacement\n');
  });

  it.runIf(process.platform !== 'win32')('never reaches a deterministic check-to-act rmdir interposer for rollback deletion', () => {
    const root = temporaryDirectory();
    const path = join(root, 'owned-directory');
    const replacement = join(root, 'user-replacement-directory');
    mkdirSync(path);
    mkdirSync(replacement);
    const parent = snapshotPerformanceSetupPath(root, root);
    const expected = snapshotPerformanceSetupPath(root, path);

    withDeterministicFinalLeafRace(root, basename(path), replacement, 'rmdir', (sentinelPath) => {
      expect(() => removePerformanceSetupOwnedDirectory({ root, path, expectedParent: parent, expected })).toThrow(/unavailable|conditional/i);
      expect(existsSync(sentinelPath)).toBe(false);
    });
    expect(lstatSync(path).isDirectory()).toBe(true);
    expect(lstatSync(replacement).isDirectory()).toBe(true);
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
