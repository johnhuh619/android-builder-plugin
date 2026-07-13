import { baselineKeyId } from './config.js';
import type {
  CompareMeasurementsInput,
  MeasurementComparison,
  PerformanceBaseline,
  PerformanceBaselineComparison,
  PerformanceMetricComparison,
  PerformanceMetricThreshold
} from './types.js';

export function compareMeasurements(input: CompareMeasurementsInput): MeasurementComparison {
  const expectedKeyId = baselineKeyId(input.baselineKey);
  const baseline = findBaseline(input, expectedKeyId);

  if (baseline.state === 'incompatible') {
    return freezeComparison({
      status: 'blocked',
      baseline,
      metrics: [],
      nextActions: [
        'Use the fixed physical device that matches the reviewed baseline or deliberately review a separate baseline.'
      ]
    });
  }

  const metricNames = [...new Set(input.baselineKey.metricNames)].sort(compareStrings);
  const unstableMetricNames = new Set(input.unstableMetricNames ?? []);
  const metrics = metricNames.map((name) =>
    compareMetric(
      name,
      input.measurements[name],
      baseline.state === 'compatible' ? baselineValue(baseline.actualKeyId, input.baselines) : undefined,
      input.thresholds[name],
      unstableMetricNames.has(name),
      baseline.state
    )
  );

  if (metrics.some((metric) => metric.status === 'missing' || metric.status === 'unstable' || metric.status === 'invalid')) {
    return freezeComparison({
      status: 'inconclusive',
      baseline,
      metrics,
      nextActions: ['Collect complete stable metric samples before making a performance claim.']
    });
  }

  if (baseline.state === 'missing') {
    return freezeComparison({
      status: 'passed',
      baseline,
      metrics,
      nextActions: ['Review this initial measurement and explicitly confirm a first-baseline update before using it for comparison.']
    });
  }

  if (metrics.some((metric) => metric.status === 'regressed')) {
    return freezeComparison({
      status: 'regressed',
      baseline,
      metrics,
      nextActions: ['Inspect the compatible metric deltas before deciding whether to investigate or update a reviewed baseline.']
    });
  }

  return freezeComparison({
    status: 'passed',
    baseline,
    metrics,
    nextActions: []
  });
}

function findBaseline(
  input: CompareMeasurementsInput,
  expectedKeyId: string
): PerformanceBaselineComparison {
  const exactBaseline = input.baselines[expectedKeyId];
  if (exactBaseline !== undefined && baselineKeyId(exactBaseline.key) === expectedKeyId) {
    return {
      state: 'compatible',
      expectedKeyId,
      actualKeyId: expectedKeyId
    };
  }

  for (const baseline of Object.values(input.baselines)) {
    if (
      baseline.key.target.module === input.baselineKey.target.module &&
      baseline.key.target.variant === input.baselineKey.target.variant &&
      baseline.key.scenarioId === input.baselineKey.scenarioId
    ) {
      return {
        state: 'incompatible',
        expectedKeyId,
        actualKeyId: baselineKeyId(baseline.key)
      };
    }
  }

  return { state: 'missing', expectedKeyId };
}

function baselineValue(
  baselineKey: string,
  baselines: Readonly<Record<string, PerformanceBaseline>>
): Readonly<Record<string, number>> | undefined {
  return baselines[baselineKey]?.metrics;
}

function compareMetric(
  name: string,
  measurement: number | undefined,
  baselineMetrics: Readonly<Record<string, number>> | undefined,
  threshold: PerformanceMetricThreshold | undefined,
  unstable: boolean,
  baselineState: PerformanceBaselineComparison['state']
): PerformanceMetricComparison {
  if (unstable) {
    return {
      name,
      measurement: finiteMeasurement(measurement),
      baseline: finiteMeasurement(baselineMetrics?.[name]),
      threshold: finiteThreshold(threshold),
      relativeChange: null,
      status: 'unstable'
    };
  }

  if (measurement === undefined) {
    return {
      name,
      measurement: null,
      baseline: finiteMeasurement(baselineMetrics?.[name]),
      threshold: finiteThreshold(threshold),
      relativeChange: null,
      status: 'missing'
    };
  }

  if (!isFiniteNonNegative(measurement)) {
    return {
      name,
      measurement: null,
      baseline: finiteMeasurement(baselineMetrics?.[name]),
      threshold: finiteThreshold(threshold),
      relativeChange: null,
      status: 'invalid'
    };
  }

  if (!isValidThreshold(threshold)) {
    return {
      name,
      measurement,
      baseline: finiteMeasurement(baselineMetrics?.[name]),
      threshold: null,
      relativeChange: null,
      status: 'invalid'
    };
  }

  if (baselineState === 'missing') {
    return {
      name,
      measurement,
      baseline: null,
      threshold: threshold.maxRelativeRegression,
      relativeChange: null,
      status: 'notCompared'
    };
  }

  const baseline = baselineMetrics?.[name];
  if (!isFinitePositive(baseline)) {
    return {
      name,
      measurement,
      baseline: null,
      threshold: threshold.maxRelativeRegression,
      relativeChange: null,
      status: 'invalid'
    };
  }

  const relativeChange = (measurement - baseline) / baseline;
  const maximumAllowedMeasurement = baseline * (1 + threshold.maxRelativeRegression);
  return {
    name,
    measurement,
    baseline,
    threshold: threshold.maxRelativeRegression,
    relativeChange,
    status: measurement > maximumAllowedMeasurement ? 'regressed' : 'passed'
  };
}

function finiteMeasurement(value: number | undefined): number | null {
  return isFiniteNonNegative(value) ? value : null;
}

function finiteThreshold(value: PerformanceMetricThreshold | undefined): number | null {
  return isValidThreshold(value) ? value.maxRelativeRegression : null;
}

function isFiniteNonNegative(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0;
}

function isFinitePositive(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value > 0;
}

function isValidThreshold(value: PerformanceMetricThreshold | undefined): value is PerformanceMetricThreshold {
  return (
    value !== undefined &&
    Number.isFinite(value.maxRelativeRegression) &&
    value.maxRelativeRegression >= 0 &&
    value.maxRelativeRegression <= 1
  );
}

function compareStrings(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

function freezeComparison(comparison: MeasurementComparison): MeasurementComparison {
  const metrics = comparison.metrics.map((metric) => Object.freeze({ ...metric }));
  const baseline = Object.freeze({ ...comparison.baseline });
  const nextActions = Object.freeze([...comparison.nextActions]);
  return Object.freeze({ ...comparison, baseline, metrics: Object.freeze(metrics), nextActions });
}
