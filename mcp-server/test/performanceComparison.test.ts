import { describe, expect, it } from 'vitest';
import { compareMeasurements } from '../src/performance/comparison.js';
import { baselineKeyId } from '../src/performance/config.js';
import type {
  PerformanceBaseline,
  PerformanceBaselineKey,
  PerformanceMetricThreshold
} from '../src/performance/types.js';

const key: PerformanceBaselineKey = {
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
  metricNames: ['startupMs']
};

const thresholds: Record<string, PerformanceMetricThreshold> = {
  startupMs: { maxRelativeRegression: 0.1 }
};

function baseline(overrides: Partial<PerformanceBaseline> = {}): PerformanceBaseline {
  return {
    key,
    metrics: { startupMs: 100 },
    ...overrides
  };
}

function comparableInput(measurement: number) {
  const value = baseline();
  return {
    baselineKey: key,
    baselines: { [baselineKeyId(key)]: value },
    measurements: { startupMs: measurement },
    thresholds
  };
}

describe('performance comparison', () => {
  it.each([
    ['at the threshold', 110, 'passed'],
    ['below the threshold', 105, 'passed'],
    ['above the threshold', 111, 'regressed'],
    ['infinitesimally above the threshold', 110.00000000001, 'regressed']
  ] as const)('classifies a measurement %s by its relative threshold', (_description, measurement, status) => {
    const result = compareMeasurements(comparableInput(measurement));

    expect(result.status).toBe(status);
    expect(result.baseline.state).toBe('compatible');
    expect(result.metrics).toEqual([
      expect.objectContaining({
        name: 'startupMs',
        baseline: 100,
        measurement,
        threshold: 0.1,
        relativeChange: expect.any(Number),
        status: status === 'regressed' ? 'regressed' : 'passed'
      })
    ]);
  });

  it('treats decimal logical equality at the threshold as passed despite relative-delta rounding', () => {
    const result = compareMeasurements({
      baselineKey: key,
      baselines: { [baselineKeyId(key)]: baseline({ metrics: { startupMs: 1 } }) },
      measurements: { startupMs: 1.1 },
      thresholds
    });

    expect(result.metrics[0]!.relativeChange).toBeGreaterThan(0.1);
    expect(result.status).toBe('passed');
    expect(result.metrics[0]!.status).toBe('passed');
  });

  it('marks unstable evidence inconclusive instead of claiming a pass', () => {
    const result = compareMeasurements({
      ...comparableInput(90),
      unstableMetricNames: ['startupMs']
    });

    expect(result).toMatchObject({
      status: 'inconclusive',
      baseline: { state: 'compatible' },
      metrics: [expect.objectContaining({ name: 'startupMs', status: 'unstable' })],
      nextActions: expect.arrayContaining([expect.any(String)])
    });
  });

  it('marks missing configured metrics inconclusive instead of treating absent data as zero', () => {
    const result = compareMeasurements({
      ...comparableInput(90),
      measurements: {}
    });

    expect(result).toMatchObject({
      status: 'inconclusive',
      baseline: { state: 'compatible' },
      metrics: [expect.objectContaining({ name: 'startupMs', status: 'missing', measurement: null })]
    });
  });

  it('blocks a comparison when a baseline is present for the scenario but incompatible with the device key', () => {
    const incompatibleKey: PerformanceBaselineKey = {
      ...key,
      device: {
        ...key.device,
        buildFingerprint: 'google/redfin/redfin:15/AP4A.250205.002/different:user/release-keys'
      }
    };
    const incompatibleBaseline = baseline({ key: incompatibleKey });

    const result = compareMeasurements({
      baselineKey: key,
      baselines: { [baselineKeyId(incompatibleKey)]: incompatibleBaseline },
      measurements: { startupMs: 90 },
      thresholds
    });

    expect(result).toMatchObject({
      status: 'blocked',
      baseline: {
        state: 'incompatible',
        expectedKeyId: baselineKeyId(key),
        actualKeyId: baselineKeyId(incompatibleKey)
      },
      nextActions: expect.arrayContaining([expect.any(String)])
    });
  });

  it('keeps a valid first measurement distinct from a before-and-after baseline claim', () => {
    const result = compareMeasurements({
      baselineKey: key,
      baselines: {},
      measurements: { startupMs: 90 },
      thresholds
    });

    expect(result).toMatchObject({
      status: 'passed',
      baseline: { state: 'missing', expectedKeyId: baselineKeyId(key) },
      metrics: [expect.objectContaining({ name: 'startupMs', status: 'notCompared', relativeChange: null })],
      nextActions: expect.arrayContaining([expect.any(String)])
    });
  });
});
