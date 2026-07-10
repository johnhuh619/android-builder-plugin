import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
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

  it('promotes a temporary artifact without overwriting an existing output', () => {
    const directory = temporaryDirectory();
    const outputPath = resolve(directory, 'comparison.json');
    const temporaryPath = temporarySibling(outputPath);
    writeFileSync(temporaryPath, 'comparison', 'utf8');

    expect(promoteArtifact('compare screenshots', temporaryPath, outputPath)).toEqual({ ok: true, path: outputPath });
    expect(readFileSync(outputPath, 'utf8')).toBe('comparison');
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
});
