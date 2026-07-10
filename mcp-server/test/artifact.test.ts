import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';

const directoryCreationRace = vi.hoisted(() => ({
  outputDir: undefined as string | undefined,
  beforeMkdir: undefined as ((fs: typeof import('node:fs')) => void) | undefined
}));

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();

  return {
    ...fs,
    mkdirSync: (...args: Parameters<typeof fs.mkdirSync>) => {
      if (String(args[0]) === directoryCreationRace.outputDir) {
        const beforeMkdir = directoryCreationRace.beforeMkdir;
        directoryCreationRace.outputDir = undefined;
        directoryCreationRace.beforeMkdir = undefined;
        beforeMkdir?.(fs);
      }

      return fs.mkdirSync(...args);
    }
  };
});

import {
  prepareArtifactDirectory,
  prepareArtifactFile,
  promoteArtifact,
  removeArtifactBestEffort,
  temporarySibling,
  writeTextArtifact
} from '../src/shared/artifact.js';

describe('artifact helpers', () => {
  const temporaryDirectories: string[] = [];

  afterEach(() => {
    directoryCreationRace.outputDir = undefined;
    directoryCreationRace.beforeMkdir = undefined;

    for (const directory of temporaryDirectories.splice(0)) {
      removeArtifactBestEffort(directory);
    }
  });

  function temporaryDirectory(): string {
    const directory = mkdtempSync(resolve(tmpdir(), 'androidbuildmcp-artifact-'));
    temporaryDirectories.push(directory);
    return directory;
  }

  it('refuses an existing artifact file', () => {
    const directory = temporaryDirectory();
    const existingPath = resolve(directory, 'comparison.json');
    writeFileSync(existingPath, 'existing', 'utf8');

    expect(prepareArtifactFile('compare screenshots', existingPath)).toMatchObject({
      ok: false,
      classification: 'ARTIFACT_EXISTS'
    });
    expect(readFileSync(existingPath, 'utf8')).toBe('existing');
  });

  it('creates a missing parent directory for an artifact file', () => {
    const outputPath = resolve(temporaryDirectory(), 'nested', 'comparison.json');

    expect(prepareArtifactFile('compare screenshots', outputPath)).toEqual({ ok: true, path: outputPath });
  });

  it('refuses a non-empty artifact directory', () => {
    const nonEmptyDirectory = resolve(temporaryDirectory(), 'screenshots');
    mkdirSync(nonEmptyDirectory);
    writeFileSync(resolve(nonEmptyDirectory, 'existing.png'), 'existing', 'utf8');

    expect(prepareArtifactDirectory('compare screenshots', nonEmptyDirectory)).toMatchObject({
      ok: false,
      classification: 'ARTIFACT_EXISTS'
    });
  });

  it('creates a missing artifact directory', () => {
    const outputDir = resolve(temporaryDirectory(), 'screenshots');

    expect(prepareArtifactDirectory('compare screenshots', outputDir)).toEqual({ ok: true, path: outputDir });
  });

  it('rejects a directory populated between the existence check and recursive creation', () => {
    const outputDir = resolve(temporaryDirectory(), 'screenshots');
    const competingArtifact = resolve(outputDir, 'external.png');
    directoryCreationRace.outputDir = outputDir;
    directoryCreationRace.beforeMkdir = (fs) => {
      fs.mkdirSync(outputDir, { recursive: true });
      fs.writeFileSync(competingArtifact, 'external', 'utf8');
    };

    expect(prepareArtifactDirectory('compare screenshots', outputDir)).toMatchObject({
      ok: false,
      classification: 'ARTIFACT_EXISTS'
    });
    expect(readFileSync(competingArtifact, 'utf8')).toBe('external');
  });

  it('promotes a temporary artifact without overwriting an existing output', () => {
    const directory = temporaryDirectory();
    const outputPath = resolve(directory, 'comparison.json');
    const temporaryPath = temporarySibling(outputPath);
    writeFileSync(temporaryPath, 'comparison', 'utf8');

    expect(promoteArtifact('compare screenshots', temporaryPath, outputPath)).toEqual({ ok: true, path: outputPath });
    expect(readFileSync(outputPath, 'utf8')).toBe('comparison');
    expect(existsSync(temporaryPath)).toBe(false);
  });

  it('refuses to promote over an existing artifact and removes the temporary source', () => {
    const directory = temporaryDirectory();
    const outputPath = resolve(directory, 'comparison.json');
    const temporaryPath = temporarySibling(outputPath);
    writeFileSync(outputPath, 'existing', 'utf8');
    writeFileSync(temporaryPath, 'replacement', 'utf8');

    expect(promoteArtifact('compare screenshots', temporaryPath, outputPath)).toMatchObject({
      ok: false,
      classification: 'ARTIFACT_EXISTS'
    });
    expect(readFileSync(outputPath, 'utf8')).toBe('existing');
    expect(existsSync(temporaryPath)).toBe(false);
  });

  it('writes a text artifact exclusively', () => {
    const outputPath = resolve(temporaryDirectory(), 'comparison.json');

    expect(writeTextArtifact('compare screenshots', outputPath, 'comparison')).toEqual({
      ok: true,
      path: outputPath
    });
    expect(readFileSync(outputPath, 'utf8')).toBe('comparison');
  });

  it('refuses to overwrite an existing text artifact', () => {
    const outputPath = resolve(temporaryDirectory(), 'comparison.json');
    writeFileSync(outputPath, 'existing', 'utf8');

    expect(writeTextArtifact('compare screenshots', outputPath, 'replacement')).toMatchObject({
      ok: false,
      classification: 'ARTIFACT_EXISTS'
    });
    expect(readFileSync(outputPath, 'utf8')).toBe('existing');
  });
});
