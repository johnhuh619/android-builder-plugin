import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  baselineKeyId,
  loadPerformanceConfig,
  parsePerformanceConfig
} from '../src/performance/config.js';
import type { PerformanceBaselineKey } from '../src/performance/types.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-config-'));
  temporaryDirectories.push(directory);
  return directory;
}

function baselineKey(overrides: Partial<PerformanceBaselineKey> = {}): PerformanceBaselineKey {
  return {
    target: { module: ':app', variant: 'release' },
    scenarioId: 'cold-start',
    device: {
      buildFingerprint: 'google/redfin/redfin:15/AP4A.250205.002/1234567:user/release-keys',
      abi: 'arm64-v8a',
      sdkInt: 35,
      display: {
        widthPx: 1080,
        heightPx: 2400,
        densityDpi: 420,
        refreshRateHz: 120
      }
    },
    metricNames: ['frameTimeMs', 'startupMs'],
    ...overrides
  };
}

function validConfig() {
  return {
    schemaVersion: 1,
    target: {
      module: ':app',
      variant: 'release',
      applicationId: 'com.example.performance'
    },
    devicePolicy: {
      requirePhysicalDevice: true,
      minBatteryPercent: 80,
      allowChargingBelowMinimum: true,
      requireUnlocked: true,
      maximumThermalState: 'LIGHT',
      display: {
        widthPx: 1080,
        heightPx: 2400,
        densityDpi: 420,
        refreshRateHz: 120
      }
    },
    scenarios: [
      {
        id: 'cold-start',
        kind: 'startup',
        actions: [
          {
            type: 'launch',
            mode: 'cold'
          }
        ]
      }
    ],
    thresholds: {
      frameTimeMs: { maxRelativeRegression: 0.1 },
      startupMs: { maxRelativeRegression: 0.1 }
    },
    baselines: {}
  };
}

function expectInvalid(input: unknown) {
  expect(parsePerformanceConfig(input)).toMatchObject({
    ok: false,
    classification: 'PERFORMANCE_CONFIG_INVALID',
    nextActions: expect.arrayContaining([expect.any(String)])
  });
}

describe('performance configuration', () => {
  it('loads, normalizes, and deeply freezes a versioned JSON configuration', () => {
    const projectRoot = temporaryDirectory();
    const configPath = join(projectRoot, '.android-performance', 'config.json');
    mkdirSync(join(projectRoot, '.android-performance'));
    writeFileSync(configPath, JSON.stringify(validConfig()), 'utf8');

    const result = loadPerformanceConfig(projectRoot);

    expect(result).toMatchObject({ ok: true, path: configPath });
    if (!result.ok || result.config === null) {
      throw new Error('expected a loaded performance configuration');
    }

    expect(result.config.schemaVersion).toBe(1);
    expect(Object.isFrozen(result.config)).toBe(true);
    expect(Object.isFrozen(result.config.scenarios)).toBe(true);
    expect(Object.isFrozen(result.config.scenarios[0]!.actions)).toBe(true);
    expect(Object.isFrozen(result.config.devicePolicy.display)).toBe(true);
  });

  it('reports a missing configuration without treating it as malformed', () => {
    const result = loadPerformanceConfig(temporaryDirectory());

    expect(result).toEqual({
      ok: true,
      path: expect.stringMatching(/\.android-performance\/config\.json$/),
      config: null
    });
  });

  it('rejects an oversized configuration before reading or parsing its contents', () => {
    const projectRoot = temporaryDirectory();
    const configPath = join(projectRoot, '.android-performance', 'config.json');
    mkdirSync(join(projectRoot, '.android-performance'));
    writeFileSync(configPath, Buffer.alloc(8 * 1024 * 1024 + 1, 0x20));

    const result = loadPerformanceConfig(projectRoot);

    expect(result).toMatchObject({
      ok: false,
      classification: 'PERFORMANCE_CONFIG_INVALID',
      nextActions: expect.arrayContaining([expect.any(String)])
    });
    if (!result.ok) {
      expect(result.stderrTail).toContain('exceeds the 8 MiB file size limit');
    }
  });

  it('rejects an unsupported schema version', () => {
    const config = validConfig();
    config.schemaVersion = 2;

    expectInvalid(config);
  });

  it('rejects duplicate scenario identifiers', () => {
    const config = validConfig();
    config.scenarios.push({
      id: 'cold-start',
      kind: 'journey',
      actions: [{ type: 'waitForIdle', timeoutMs: 1_000 }]
    });

    expectInvalid(config);
  });

  it('rejects scenario IDs and action fields the generated Java harness cannot preserve exactly', () => {
    const unsafeId = validConfig();
    unsafeId.scenarios[0]!.id = 'cold start/one';
    expectInvalid(unsafeId);

    const unsupportedTarget = validConfig();
    unsupportedTarget.target = { ...unsupportedTarget.target, launchActivity: '.MainActivity' };
    expectInvalid(unsupportedTarget);

    const unsupportedSwipeDuration = validConfig();
    unsupportedSwipeDuration.scenarios = [{
      id: 'journey',
      kind: 'journey',
      actions: [{ type: 'swipe', selector: { resourceId: 'list' }, direction: 'up', distance: 'medium', durationMs: 100 }]
    }];
    expectInvalid(unsupportedSwipeDuration);

    const unsupportedLaunchTimeout = validConfig();
    unsupportedLaunchTimeout.scenarios[0]!.actions[0] = { type: 'launch', mode: 'cold', timeoutMs: 30_000 };
    expectInvalid(unsupportedLaunchTimeout);
  });

  it.each([
    ['an empty selector', {}],
    ['a blank selector value', { resourceId: '   ' }]
  ])('rejects %s on a UI action', (_description, selector) => {
    const config = validConfig();
    config.scenarios = [
      {
        id: 'journey',
        kind: 'journey',
        actions: [{ type: 'tap', selector }]
      }
    ];

    expectInvalid(config);
  });

  it('rejects coordinate-shaped actions instead of accepting baseline-unsafe taps', () => {
    const config = validConfig();
    config.scenarios = [
      {
        id: 'journey',
        kind: 'journey',
        actions: [{ type: 'tap', x: 300, y: 640 }]
      }
    ];

    expectInvalid(config);
  });

  it.each([
    ['a device serial', { deviceSerial: 'R5CT31ABCXY' }],
    ['raw command output', { rawOutput: 'adb benchmark raw output' }],
    ['a raw artifact path', { benchmarkOutputPath: '/tmp/benchmark.json' }]
  ])('rejects configuration containing %s', (_description, forbiddenField) => {
    expectInvalid({ ...validConfig(), ...forbiddenField });
  });

  it('rejects reserved record keys instead of silently dropping them during normalization', () => {
    const config = validConfig();
    Object.defineProperty(config.thresholds, '__proto__', {
      value: { maxRelativeRegression: 0.1 },
      enumerable: true
    });

    expectInvalid(config);
  });

  it('rejects whitespace-padded metric record keys instead of merging them during normalization', () => {
    const config = validConfig();
    config.thresholds[' startupMs'] = { maxRelativeRegression: 0.2 };

    expectInvalid(config);
  });

  it('reports deeply nested malformed configuration input as invalid without throwing', () => {
    let nested: Record<string, unknown> = {};
    for (let index = 0; index < 20_000; index += 1) {
      nested = { next: nested };
    }

    expect(() => expectInvalid({ ...validConfig(), unexpected: nested })).not.toThrow();
  });

  it('rejects direct parser input whose configuration fields come from a prototype', () => {
    const inheritedConfig: object = Object.create(validConfig());

    expectInvalid(inheritedConfig);
  });

  it('stops a flat oversized input before Zod creates an unbounded unknown-key report', () => {
    const config: Record<string, unknown> = { ...validConfig() };
    for (let index = 0; index <= 50_000; index += 1) {
      config[`unexpected${index}`] = index;
    }

    const result = parsePerformanceConfig(config);

    expect(result).toMatchObject({ ok: false, classification: 'PERFORMANCE_CONFIG_INVALID' });
    if (!result.ok) {
      expect(result.stderrTail).toContain('structural safety limit');
      expect(result.stderrTail).not.toContain('Unrecognized key');
    }
  });

  it('stops a sparse oversized array before Zod traverses its holes', () => {
    const config = validConfig();
    config.scenarios = new Array(50_001);

    const result = parsePerformanceConfig(config);

    expect(result).toMatchObject({
      ok: false,
      classification: 'PERFORMANCE_CONFIG_INVALID',
      nextActions: expect.arrayContaining([expect.any(String)])
    });
    if (!result.ok) {
      expect(result.stderrTail).toContain('structural safety limit');
      expect(result.stderrTail).not.toContain('Too big');
    }
  });

  it.each([
    ['a non-physical device policy', { requirePhysicalDevice: false }],
    ['a battery floor below 80 percent', { minBatteryPercent: 79 }],
    ['an unlocked-device opt-out', { requireUnlocked: false }],
    ['a thermal policy above LIGHT', { maximumThermalState: 'MODERATE' }]
  ])('rejects %s', (_description, weakerPolicy) => {
    const config = validConfig();
    config.devicePolicy = { ...config.devicePolicy, ...weakerPolicy };

    expectInvalid(config);
  });

  it('applies the immutable policy floors when the eligible policy fields are omitted', () => {
    const config = validConfig();
    config.devicePolicy = {
      display: config.devicePolicy.display
    };

    const result = parsePerformanceConfig(config);

    expect(result).toMatchObject({
      ok: true,
      config: {
        devicePolicy: {
          requirePhysicalDevice: true,
          minBatteryPercent: 80,
          allowChargingBelowMinimum: true,
          requireUnlocked: true,
          maximumThermalState: 'LIGHT'
        }
      }
    });
  });

  it('produces the same baseline key ID for semantically identical keys in different orders', () => {
    const ordered = baselineKey();
    const reordered: PerformanceBaselineKey = {
      metricNames: ['startupMs', 'frameTimeMs'],
      device: {
        display: {
          refreshRateHz: 120,
          densityDpi: 420,
          heightPx: 2400,
          widthPx: 1080
        },
        sdkInt: 35,
        abi: 'arm64-v8a',
        buildFingerprint: 'google/redfin/redfin:15/AP4A.250205.002/1234567:user/release-keys'
      },
      scenarioId: 'cold-start',
      target: { variant: 'release', module: ':app' }
    };

    expect(baselineKeyId(ordered)).toEqual(baselineKeyId(reordered));
  });

  it('rejects an unbounded set of configured metric thresholds', () => {
    const config = validConfig();
    for (let index = 0; index <= 64; index += 1) {
      config.thresholds[`metric${index}`] = { maxRelativeRegression: 0.1 };
    }

    expectInvalid(config);
  });

  it('rejects an unbounded set of reviewed baseline summaries', () => {
    const config = validConfig();
    const baselines: Record<string, { key: PerformanceBaselineKey; metrics: Record<string, number> }> = {};

    for (let index = 0; index <= 256; index += 1) {
      const key = baselineKey({
        device: {
          ...baselineKey().device,
          buildFingerprint: `google/redfin/redfin:15/AP4A.250205.002/baseline-${index}:user/release-keys`
        }
      });
      baselines[baselineKeyId(key)] = {
        key,
        metrics: {
          frameTimeMs: 16,
          startupMs: 100
        }
      };
    }
    config.baselines = baselines;

    expectInvalid(config);
  });
});
