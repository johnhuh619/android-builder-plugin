import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
});
