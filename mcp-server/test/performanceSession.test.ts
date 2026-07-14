import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baselineKeyId, parsePerformanceConfig } from '../src/performance/config.js';
import { runPerformanceSession, type PerformanceSessionDependencies } from '../src/performance/session.js';
import type { DeviceSnapshot, QualifyDeviceResult } from '../src/performance/deviceQualification.js';

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-session-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function config(baseline = 100): ReturnType<typeof parsePerformanceConfig> {
  const base = {
    schemaVersion: 1,
    target: { module: ':app', variant: 'release', applicationId: 'com.example.app' },
    devicePolicy: {
      requirePhysicalDevice: true,
      minBatteryPercent: 80,
      allowChargingBelowMinimum: true,
      requireUnlocked: true,
      maximumThermalState: 'LIGHT',
      display: { widthPx: 1080, heightPx: 2400 }
    },
    scenarios: [{ id: 'cold-start', kind: 'startup', actions: [{ type: 'launch', mode: 'cold' }] }],
    thresholds: { startupMs: { maxRelativeRegression: 0.1 } },
    baselines: {}
  };
  if (baseline === 0) return parsePerformanceConfig(base);
  const key = {
    target: { module: ':app', variant: 'release' },
    scenarioId: 'cold-start',
    device: { buildFingerprint: 'fingerprint', abi: 'arm64-v8a', sdkInt: 36, display: { widthPx: 1080, heightPx: 2400 } },
    metricNames: ['startupMs']
  };
  return parsePerformanceConfig({ ...base, baselines: { [baselineKeyId(key)]: { key, metrics: { startupMs: baseline } } } });
}

const snapshot: DeviceSnapshot = {
  deviceId: 'physical-1',
  state: 'device',
  isEmulator: false,
  fingerprint: { buildFingerprint: 'fingerprint', abi: 'arm64-v8a', sdkInt: 36, display: { widthPx: 1080, heightPx: 2400 } },
  batteryPercent: 100,
  charging: false,
  locked: false,
  thermalState: 'NONE'
};

function dependencies(project: string, parsed: ReturnType<typeof config>, benchmarkOutput: string, qualification?: QualifyDeviceResult): PerformanceSessionDependencies {
  if (!parsed.ok) throw new Error(parsed.stderrTail);
  const run = vi.fn(async (_file: string, args: string[]) => {
    if (args.some((arg) => arg.includes('generateReleaseBaselineProfile'))) {
      const profile = join(project, 'app', 'build', 'outputs', 'baseline-prof.txt');
      mkdirSync(join(profile, '..'), { recursive: true });
      writeFileSync(profile, 'HSPLcom/example/App;', 'utf8');
      return { ok: true as const, command: 'gradlew profile', exitCode: 0 as const, stdout: `Baseline profile generated at ${pathToFileURL(profile).href}`, stderr: '' };
    }
    if (args.some((arg) => arg.includes('lintRelease'))) {
      return { ok: false as const, classification: 'COMMAND_FAILED' as const, command: 'gradlew lint', exitCode: 1, stdoutTail: '', stderrTail: 'advisory warning', nextActions: [] };
    }
    const report = join(project, 'performance-benchmark', 'build', 'outputs', 'connected_android_test_additional_output', 'releaseAndroidTest', 'connected', 'physical-1', 'generated-benchmarkData.json');
    mkdirSync(join(report, '..'), { recursive: true });
    writeFileSync(report, benchmarkOutput, 'utf8');
    return { ok: true as const, command: 'gradlew benchmark', exitCode: 0 as const, stdout: benchmarkOutput, stderr: '' };
  });
  return {
    inspectProject: () => ({ status: 'recognized', projectRoot: project, lintTask: ':app:lintRelease' }) as never,
    loadConfig: () => ({ ok: true, path: '/unused/config.json', config: parsed.config }),
    qualifyDevice: async () => qualification ?? ({ status: 'qualified', snapshot, violations: [], nextActions: [] }),
    runCommand: run,
    now: () => 0
  };
}

describe('runPerformanceSession', () => {
  it('records advisory lint but reports a compatible within-threshold measurement as passed', async () => {
    const project = temporaryDirectory();
    const output = resolve(temporaryDirectory(), 'evidence');
    const result = await runPerformanceSession({ cwd: project, deviceId: 'physical-1', outputDir: output }, dependencies(project, config(100), '{"metrics":{"startupMs":105}}'));

    expect(result).toMatchObject({ status: 'passed', lint: { advisory: true } });
    expect(existsSync(join(output, 'performance-summary.json'))).toBe(true);
    expect(readFileSync(join(output, 'baseline-profile-cold-start.txt'), 'utf8')).toContain('HSPLcom/example/App;');
    expect(readFileSync(join(output, 'performance-summary.json'), 'utf8')).toContain('passed');
  });

  it('distinguishes a compatible regression from a command failure', async () => {
    const project = temporaryDirectory();
    const result = await runPerformanceSession({
      cwd: project, deviceId: 'physical-1', outputDir: resolve(temporaryDirectory(), 'evidence')
    }, dependencies(project, config(100), '{"metrics":{"startupMs":111}}'));
    expect(result).toMatchObject({ status: 'regressed' });
  });

  it('reports malformed metric evidence as inconclusive and preserves the summary', async () => {
    const output = resolve(temporaryDirectory(), 'evidence');
    const project = temporaryDirectory();
    const result = await runPerformanceSession({ cwd: project, deviceId: 'physical-1', outputDir: output }, dependencies(project, config(100), 'BUILD SUCCESSFUL'));
    expect(result).toMatchObject({ status: 'inconclusive' });
    expect(existsSync(join(output, 'performance-summary.json'))).toBe(true);
  });

  it('blocks an emulator or policy failure before creating output evidence', async () => {
    const output = resolve(temporaryDirectory(), 'evidence');
    const blocked: QualifyDeviceResult = { status: 'blocked', snapshot: null, violations: [{ code: 'emulator', message: 'no' }], nextActions: [] };
    const project = temporaryDirectory();
    const result = await runPerformanceSession({ cwd: project, deviceId: 'emulator-5554', outputDir: output }, dependencies(project, config(100), '{"metrics":{"startupMs":100}}', blocked));
    expect(result).toMatchObject({ status: 'blocked' });
    expect(existsSync(output)).toBe(false);
  });

  it('reports a required benchmark command failure as failed while retaining a summary', async () => {
    const output = resolve(temporaryDirectory(), 'evidence');
    const project = temporaryDirectory();
    const parsed = config(100);
    if (!parsed.ok) throw new Error(parsed.stderrTail);
    const result = await runPerformanceSession({ cwd: project, deviceId: 'physical-1', outputDir: output }, {
      ...dependencies(project, parsed, '{"metrics":{"startupMs":100}}'),
      runCommand: async () => ({ ok: false, classification: 'COMMAND_FAILED', command: 'gradlew benchmark', exitCode: 1, stdoutTail: '', stderrTail: 'boom', nextActions: [] })
    });
    expect(result).toMatchObject({ status: 'failed' });
    expect(existsSync(join(output, 'performance-summary.json'))).toBe(true);
  });
});
