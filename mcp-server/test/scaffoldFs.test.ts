import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { scaffoldFileSystem } from '../src/project/scaffoldFs.js';

describe('scaffold filesystem adapter', () => {
  it('atomically creates unique staging directories from a sibling prefix', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'android-scaffold-stage-'));
    const prefix = join(tempDir, 'PortFixture.tmp-');

    try {
      const first = scaffoldFileSystem.createStagingDirectory(prefix);
      const second = scaffoldFileSystem.createStagingDirectory(prefix);

      expect(first.path).not.toBe(second.path);
      expect(first.path.startsWith(prefix)).toBe(true);
      expect(second.path.startsWith(prefix)).toBe(true);
      expect(statSync(first.path).isDirectory()).toBe(true);
      expect(statSync(second.path).isDirectory()).toBe(true);
      expect(scaffoldFileSystem.capturePathIdentity(first.path)).toEqual(first.identity);
      expect(scaffoldFileSystem.capturePathIdentity(second.path)).toEqual(second.identity);

      const childPath = join(first.path, 'owned-child');
      const childIdentity = scaffoldFileSystem.createOwnedDirectory(childPath);
      expect(scaffoldFileSystem.capturePathIdentity(childPath)).toEqual(childIdentity);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('creates and writes an exclusive file through an owned descriptor', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'android-scaffold-fs-'));
    const outputPath = join(tempDir, 'gradlew');
    let descriptor: number | undefined;

    try {
      descriptor = scaffoldFileSystem.openExclusiveFile(outputPath, 0o755);
      const descriptorIdentity = scaffoldFileSystem.captureDescriptorIdentity(descriptor);
      scaffoldFileSystem.writeDescriptor(descriptor, Buffer.from('#!/bin/sh\n'));
      scaffoldFileSystem.preserveMode(descriptor, 0o755);
      scaffoldFileSystem.closeDescriptor(descriptor);
      descriptor = undefined;

      const pathIdentity = scaffoldFileSystem.capturePathIdentity(outputPath);
      expect(pathIdentity).toEqual(descriptorIdentity);
      expect(readFileSync(outputPath, 'utf8')).toBe('#!/bin/sh\n');
      if (process.platform !== 'win32') {
        expect(statSync(outputPath).mode & 0o111).toBe(0o111);
      }
      expect(() => scaffoldFileSystem.openExclusiveFile(outputPath, 0o644)).toThrow(
        expect.objectContaining({ code: 'EEXIST' })
      );
      expect(existsSync(outputPath)).toBe(true);
    } finally {
      if (descriptor !== undefined) {
        scaffoldFileSystem.closeDescriptor(descriptor);
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform !== 'win32')('rejects symlinks on existing-file inspection opens', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'android-scaffold-open-'));
    const targetPath = join(tempDir, 'target');
    const symlinkPath = join(tempDir, 'link');
    let descriptor: number | undefined;

    try {
      writeFileSync(targetPath, 'external');
      symlinkSync(targetPath, symlinkPath);

      expect(() => {
        descriptor = scaffoldFileSystem.openExistingFile(symlinkPath);
      }).toThrow(/Refusing scaffold inspection open for symlink/);
      expect(descriptor).toBeUndefined();
    } finally {
      if (descriptor !== undefined) {
        scaffoldFileSystem.closeDescriptor(descriptor);
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform !== 'win32')('opens a FIFO for inspection without blocking', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'android-scaffold-fifo-'));
    const fifoPath = join(tempDir, 'replacement-fifo');

    try {
      const mkfifo = spawnSync('mkfifo', [fifoPath], { encoding: 'utf8' });
      expect(mkfifo.status, mkfifo.stderr).toBe(0);

      const adapterUrl = pathToFileURL(
        resolve(process.cwd(), 'src/project/scaffoldFs.ts')
      ).href;
      const script = `
        import { scaffoldFileSystem } from ${JSON.stringify(adapterUrl)};
        const descriptor = scaffoldFileSystem.openExistingFile(process.argv[1]);
        scaffoldFileSystem.closeDescriptor(descriptor);
        process.stdout.write('opened');
      `;
      const child = spawnSync(
        resolve(process.cwd(), 'node_modules/.bin/tsx'),
        ['--eval', script, fifoPath],
        { encoding: 'utf8', timeout: 750 }
      );

      expect(child.error).toBeUndefined();
      expect(child.status, child.stderr).toBe(0);
      expect(child.stdout).toBe('opened');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
