import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createPerformanceSessionArtifacts,
  type PerformanceSessionArtifacts
} from '../src/performance/sessionArtifacts.js';

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-artifacts-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function artifacts(cwd: string, outputDir: string): PerformanceSessionArtifacts {
  const result = createPerformanceSessionArtifacts({ cwd, outputDir, sessionId: 'session-1' });
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.stderrTail);
  }
  return result.artifacts;
}

describe('performance session artifacts', () => {
  it('creates one exclusive external session directory and writes a deterministic sanitized manifest', () => {
    const project = temporaryDirectory();
    const output = resolve(temporaryDirectory(), 'evidence');
    const store = artifacts(project, output);

    store.recordCommand('benchmark', {
      ok: true,
      command: 'gradlew benchmark --api-token super-secret',
      exitCode: 0,
      stdout: 'Authorization: Bearer abc123\nmetric=123',
      stderr: 'password=hunter2'
    });
    const manifest = store.writeManifest({ status: 'passed', deviceId: 'device-serial-is-external-only' });

    expect(manifest.ok).toBe(true);
    expect(existsSync(join(output, 'performance-manifest.json'))).toBe(true);
    const text = readFileSync(join(output, 'performance-manifest.json'), 'utf8');
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain('abc123');
    expect(text).not.toContain('hunter2');
    expect(text).toContain('metric=123');
    expect(store.path).toBe(output);
  });

  it('writes exactly one exclusive machine-readable summary while retaining earlier evidence', () => {
    const project = temporaryDirectory();
    const output = resolve(temporaryDirectory(), 'evidence');
    const store = artifacts(project, output);
    store.recordCommand('lint', {
      ok: false,
      classification: 'COMMAND_FAILED',
      command: 'lint --token secret',
      exitCode: 1,
      stdoutTail: 'stdout token: secret',
      stderrTail: 'failure password=secret',
      nextActions: []
    });

    expect(store.writeSummary({ status: 'failed', partialEvidence: true }).ok).toBe(true);
    expect(store.writeSummary({ status: 'failed', partialEvidence: true }).ok).toBe(false);
    expect(readFileSync(join(output, 'performance-summary.json'), 'utf8')).toContain('partialEvidence');
    expect(store.writeManifest({ status: 'failed' }).ok).toBe(true);
    expect(readFileSync(join(output, 'performance-manifest.json'), 'utf8')).toContain('[REDACTED]');
  });

  it('copies regular evidence only once and fails closed when a destination already exists', () => {
    const project = temporaryDirectory();
    const externalParent = temporaryDirectory();
    const output = join(externalParent, 'evidence');
    const source = join(externalParent, 'report.json');
    writeFileSync(source, '{"metrics":{"startupMs":100}}', 'utf8');
    const store = artifacts(project, output);

    expect(store.copyEvidence('macrobenchmark.json', source).ok).toBe(true);
    writeFileSync(join(output, 'baseline.txt'), 'racing-content', 'utf8');
    expect(store.copyEvidence('baseline.txt', source)).toMatchObject({ ok: false, classification: expect.any(String) });
    expect(readFileSync(join(output, 'baseline.txt'), 'utf8')).toBe('racing-content');
  });

  it('refuses source-tree outputs and pre-existing output paths without mutating them', () => {
    const project = temporaryDirectory();
    const inside = join(project, 'evidence');
    mkdirSync(inside);
    writeFileSync(join(inside, 'keep.txt'), 'keep', 'utf8');
    const externalParent = temporaryDirectory();
    const existing = join(externalParent, 'existing');
    mkdirSync(existing);
    writeFileSync(join(existing, 'keep.txt'), 'keep', 'utf8');

    for (const outputDir of [project, inside, existing]) {
      const result = createPerformanceSessionArtifacts({ cwd: project, outputDir, sessionId: 'session-1' });
      expect(result).toMatchObject({ ok: false, classification: expect.any(String) });
    }
    expect(readFileSync(join(inside, 'keep.txt'), 'utf8')).toBe('keep');
    expect(readFileSync(join(existing, 'keep.txt'), 'utf8')).toBe('keep');
  });

  it('resolves a symlinked external-looking parent before refusing source-tree evidence', () => {
    const project = temporaryDirectory();
    const externalParent = temporaryDirectory();
    const linkedParent = join(externalParent, 'out-link');
    symlinkSync(project, linkedParent);

    const result = createPerformanceSessionArtifacts({ cwd: project, outputDir: join(linkedParent, 'evidence'), sessionId: 'session-1' });

    expect(result).toMatchObject({ ok: false, classification: expect.any(String) });
    expect(existsSync(join(project, 'evidence'))).toBe(false);
  });
});
