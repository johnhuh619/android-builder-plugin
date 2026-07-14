import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { baselineKeyId } from '../src/performance/config.js';
import { updatePerformanceBaseline } from '../src/performance/baselineUpdate.js';

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-baseline-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function key() {
  return {
    target: { module: ':app', variant: 'release' },
    scenarioId: 'cold-start',
    device: { buildFingerprint: 'fingerprint', abi: 'arm64-v8a', sdkInt: 36, display: { widthPx: 1080, heightPx: 2400 } },
    metricNames: ['startupMs']
  };
}

function writeConfig(project: string): void {
  mkdirSync(join(project, '.android-performance'));
  writeFileSync(join(project, '.android-performance/config.json'), JSON.stringify({
    schemaVersion: 1,
    target: { module: ':app', variant: 'release', applicationId: 'com.example.app' },
    devicePolicy: { requirePhysicalDevice: true, minBatteryPercent: 80, allowChargingBelowMinimum: true, requireUnlocked: true, maximumThermalState: 'LIGHT', display: { widthPx: 1080, heightPx: 2400 } },
    scenarios: [{ id: 'cold-start', kind: 'startup', actions: [{ type: 'launch', mode: 'cold' }] }],
    thresholds: { startupMs: { maxRelativeRegression: 0.1 } },
    baselines: {}
  }, null, 2));
}

describe('updatePerformanceBaseline', () => {
  it('returns an exact manual-only first-baseline patch from an external passed summary without mutating config', () => {
    const project = temporaryDirectory();
    const evidence = temporaryDirectory();
    writeConfig(project);
    const configPath = join(project, '.android-performance/config.json');
    const before = readFileSync(configPath, 'utf8');
    const baselineKey = key();
    const summaryPath = join(evidence, 'performance-summary.json');
    writeFileSync(summaryPath, JSON.stringify({
      status: 'passed',
      baselineCandidates: [{ scenarioId: 'cold-start', key: baselineKey, metrics: { startupMs: 100 }, baseline: { state: 'missing' } }]
    }));

    const result = updatePerformanceBaseline({ cwd: project, summaryPath });

    expect(result).toMatchObject({ status: 'manual_required', path: configPath });
    if (result.status === 'manual_required') {
      expect(result.after).toContain(baselineKeyId(baselineKey));
      expect(result.after).toContain('"startupMs": 100');
    }
    expect(readFileSync(configPath, 'utf8')).toBe(before);
  });

  it('rejects regressed, in-source, existing-baseline, and confirmation-token update attempts without writes', () => {
    const project = temporaryDirectory();
    const evidence = temporaryDirectory();
    writeConfig(project);
    const summaryPath = join(evidence, 'performance-summary.json');
    writeFileSync(summaryPath, JSON.stringify({ status: 'regressed', baselineCandidates: [] }));

    expect(updatePerformanceBaseline({ cwd: project, summaryPath })).toMatchObject({ status: 'blocked' });
    expect(updatePerformanceBaseline({ cwd: project, summaryPath: join(project, 'performance-summary.json') })).toMatchObject({ status: 'blocked' });
    expect(updatePerformanceBaseline({ cwd: project, summaryPath, confirmationToken: 'unsafe' })).toMatchObject({ status: 'blocked' });
  });
});
