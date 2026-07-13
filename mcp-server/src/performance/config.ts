import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { fail, ok, type Failure, type Success } from '../shared/result.js';
import type {
  PerformanceBaseline,
  PerformanceBaselineKey,
  PerformanceConfig,
  PerformanceDeviceFingerprint,
  PerformanceDevicePolicy,
  PerformanceDisplay,
  PerformanceMetricThreshold,
  PerformancePerfettoCapture,
  PerformanceScenario,
  PerformanceTarget,
  ScenarioAction,
  UiSelector
} from './types.js';

export const PERFORMANCE_CONFIG_RELATIVE_PATH = join('.android-performance', 'config.json');

const MAX_SCENARIOS = 100;
const MAX_ACTIONS_PER_SCENARIO = 64;
const MAX_SELECTOR_LENGTH = 512;
const MAX_METRIC_COUNT = 64;
const MAX_METRIC_VALUE = 1_000_000_000;
const MAX_BASELINE_SUMMARIES = 256;
const MAX_TRACE_CATEGORIES = 32;
const MAX_CONFIG_INPUT_NODES = 50_000;
const MAX_CONFIG_FILE_BYTES = 8 * 1024 * 1024;
const RESERVED_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const nonBlankString = z.string().trim().min(1);
const boundedPositiveInteger = (maximum: number) => z.number().int().min(1).max(maximum);

const displaySchema = z
  .object({
    widthPx: boundedPositiveInteger(20_000),
    heightPx: boundedPositiveInteger(20_000),
    densityDpi: boundedPositiveInteger(2_000).optional(),
    refreshRateHz: z.number().finite().positive().max(1_000).optional()
  })
  .strict();

const targetSchema = z
  .object({
    module: nonBlankString.max(256),
    variant: nonBlankString.max(128),
    applicationId: nonBlankString.max(512),
    launchActivity: nonBlankString.max(512).optional()
  })
  .strict();

const devicePolicySchema = z
  .object({
    requirePhysicalDevice: z.literal(true).default(true),
    minBatteryPercent: z.number().int().min(80).max(100).default(80),
    allowChargingBelowMinimum: z.boolean().default(true),
    requireUnlocked: z.literal(true).default(true),
    maximumThermalState: z.enum(['NONE', 'LIGHT']).default('LIGHT'),
    display: displaySchema
  })
  .strict();

const selectorSchema = z
  .object({
    resourceId: nonBlankString.max(MAX_SELECTOR_LENGTH).optional(),
    contentDescription: nonBlankString.max(MAX_SELECTOR_LENGTH).optional(),
    text: nonBlankString.max(MAX_SELECTOR_LENGTH).optional(),
    className: nonBlankString.max(MAX_SELECTOR_LENGTH).optional()
  })
  .strict()
  .superRefine((selector, context) => {
    if (
      selector.resourceId === undefined &&
      selector.contentDescription === undefined &&
      selector.text === undefined &&
      selector.className === undefined
    ) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'A UI selector must include at least one stable field.' });
    }
  });

const scenarioActionSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('launch'),
      mode: z.enum(['cold', 'warm']),
      timeoutMs: boundedPositiveInteger(120_000)
    })
    .strict(),
  z
    .object({
      type: z.literal('waitForIdle'),
      timeoutMs: boundedPositiveInteger(60_000)
    })
    .strict(),
  z
    .object({
      type: z.literal('tap'),
      selector: selectorSchema
    })
    .strict(),
  z
    .object({
      type: z.literal('typeText'),
      selector: selectorSchema,
      text: nonBlankString.max(4_000)
    })
    .strict(),
  z
    .object({
      type: z.literal('swipe'),
      selector: selectorSchema,
      direction: z.enum(['up', 'down', 'left', 'right']),
      distance: z.enum(['short', 'medium', 'long']),
      durationMs: boundedPositiveInteger(10_000).optional()
    })
    .strict()
]);

const perfettoCaptureSchema = z
  .object({
    durationMs: boundedPositiveInteger(120_000),
    categories: z.array(nonBlankString.max(128)).max(MAX_TRACE_CATEGORIES).default([])
  })
  .strict()
  .superRefine((capture, context) => {
    if (new Set(capture.categories).size !== capture.categories.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Perfetto categories must be unique.' });
    }
  });

const scenarioSchema = z
  .object({
    id: nonBlankString.max(128),
    kind: z.enum(['startup', 'journey']),
    actions: z.array(scenarioActionSchema).min(1).max(MAX_ACTIONS_PER_SCENARIO),
    capturePerfetto: perfettoCaptureSchema.optional()
  })
  .strict();

const metricNameSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((name) => name === name.trim(), 'Metric names must not have leading or trailing whitespace.');

const metricThresholdSchema = z
  .object({
    maxRelativeRegression: z.number().finite().min(0).max(1)
  })
  .strict();

const baselineKeySchema = z
  .object({
    target: z
      .object({
        module: nonBlankString.max(256),
        variant: nonBlankString.max(128)
      })
      .strict(),
    scenarioId: nonBlankString.max(128),
    device: z
      .object({
        buildFingerprint: nonBlankString.max(2_000),
        abi: nonBlankString.max(128),
        sdkInt: boundedPositiveInteger(1_000),
        display: displaySchema
      })
      .strict(),
    metricNames: z.array(metricNameSchema).min(1).max(MAX_METRIC_COUNT)
  })
  .strict()
  .superRefine((key, context) => {
    if (new Set(key.metricNames).size !== key.metricNames.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Baseline metric names must be unique.' });
    }
  });

const baselineSchema = z
  .object({
    key: baselineKeySchema,
    metrics: z.record(metricNameSchema, z.number().finite().positive().max(MAX_METRIC_VALUE))
  })
  .strict()
  .superRefine((baseline, context) => {
    const metricNames = [...baseline.key.metricNames].sort(compareStrings);
    const actualNames = Object.keys(baseline.metrics).sort(compareStrings);

    if (!sameStringList(metricNames, actualNames)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Baseline metric values must exactly match the baseline key metric names.'
      });
    }
  });

const performanceConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    target: targetSchema,
    devicePolicy: devicePolicySchema,
    scenarios: z.array(scenarioSchema).min(1).max(MAX_SCENARIOS),
    thresholds: z.record(metricNameSchema, metricThresholdSchema),
    baselines: z.record(baselineSchema).default({})
  })
  .strict()
  .superRefine((config, context) => {
    const scenarioIds = config.scenarios.map((scenario) => scenario.id);
    if (new Set(scenarioIds).size !== scenarioIds.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['scenarios'], message: 'Scenario IDs must be unique.' });
    }

    const thresholdNames = Object.keys(config.thresholds);
    if (thresholdNames.length === 0) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['thresholds'], message: 'At least one metric threshold is required.' });
    }
    if (thresholdNames.length > MAX_METRIC_COUNT) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['thresholds'],
        message: `At most ${MAX_METRIC_COUNT} metric thresholds are allowed.`
      });
    }

    if (Object.keys(config.baselines).length > MAX_BASELINE_SUMMARIES) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['baselines'],
        message: `At most ${MAX_BASELINE_SUMMARIES} reviewed baseline summaries are allowed.`
      });
    }

    for (const [storedKeyId, baseline] of Object.entries(config.baselines)) {
      const normalizedKey = normalizeBaselineKey(baseline.key);
      const expectedKeyId = baselineKeyId(normalizedKey);

      if (storedKeyId !== expectedKeyId) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baselines', storedKeyId],
          message: 'Baseline record key must equal the canonical baseline key ID.'
        });
      }

      if (
        normalizedKey.target.module !== config.target.module ||
        normalizedKey.target.variant !== config.target.variant
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baselines', storedKeyId, 'key', 'target'],
          message: 'Baseline target must match the configuration target.'
        });
      }

      if (!scenarioIds.includes(normalizedKey.scenarioId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baselines', storedKeyId, 'key', 'scenarioId'],
          message: 'Baseline scenario ID must reference a declared scenario.'
        });
      }

      for (const metricName of normalizedKey.metricNames) {
        if (config.thresholds[metricName] === undefined) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['baselines', storedKeyId, 'key', 'metricNames'],
            message: `Baseline metric ${metricName} must have a configured threshold.`
          });
        }
      }
    }
  });

type ParsedPerformanceConfig = z.output<typeof performanceConfigSchema>;

export type ParsePerformanceConfigResult = Success<{ config: PerformanceConfig }> | Failure;

export type LoadPerformanceConfigResult = Success<{ path: string; config: PerformanceConfig | null }> | Failure;

export function parsePerformanceConfig(input: unknown): ParsePerformanceConfigResult {
  const inputSafetyIssue = inspectConfigurationInput(input);
  if (inputSafetyIssue !== null) {
    return invalidConfigurationFailure(inputSafetyIssue);
  }

  const parsed = performanceConfigSchema.safeParse(input);
  if (!parsed.success) {
    return invalidConfigurationFailure(formatZodIssues(parsed.error));
  }

  return ok({ config: normalizePerformanceConfig(parsed.data) });
}

export function loadPerformanceConfig(projectRoot: string): LoadPerformanceConfigResult {
  const path = join(projectRoot, PERFORMANCE_CONFIG_RELATIVE_PATH);
  let fileSize: number;

  try {
    fileSize = statSync(path).size;
  } catch (error: unknown) {
    if (nodeErrorCode(error) === 'ENOENT') {
      return ok({ path, config: null });
    }

    return invalidConfigurationFailure(`Unable to inspect ${path}: ${errorMessage(error)}`, `inspect ${path}`);
  }

  if (fileSize > MAX_CONFIG_FILE_BYTES) {
    return invalidConfigurationFailure(
      `Performance configuration at ${path} exceeds the 8 MiB file size limit.`,
      `inspect ${path}`
    );
  }

  let contents: string;

  try {
    contents = readFileSync(path, 'utf8');
  } catch (error: unknown) {
    return invalidConfigurationFailure(`Unable to read ${path}: ${errorMessage(error)}`, `read ${path}`);
  }

  let input: unknown;
  try {
    input = JSON.parse(contents) as unknown;
  } catch (error: unknown) {
    return invalidConfigurationFailure(`Invalid JSON in ${path}: ${errorMessage(error)}`, `parse ${path}`);
  }

  const parsed = parsePerformanceConfig(input);
  if (!parsed.ok) {
    return invalidConfigurationFailure(parsed.stderrTail, `parse ${path}`);
  }

  return ok({ path, config: parsed.config });
}

export function baselineKeyId(key: PerformanceBaselineKey): string {
  const normalizedKey = normalizeBaselineKey(key);
  return createHash('sha256').update(canonicalJson(normalizedKey), 'utf8').digest('hex');
}

function invalidConfigurationFailure(message: string, command = 'parse performance configuration'): Failure {
  return fail('PERFORMANCE_CONFIG_INVALID', command, null, '', message, [
    'Repair the versioned .android-performance/config.json file and retry the inspection.'
  ]);
}

function normalizePerformanceConfig(config: ParsedPerformanceConfig): PerformanceConfig {
  const target: PerformanceTarget = {
    module: config.target.module,
    variant: config.target.variant,
    applicationId: config.target.applicationId,
    ...(config.target.launchActivity === undefined ? {} : { launchActivity: config.target.launchActivity })
  };
  const devicePolicy: PerformanceDevicePolicy = {
    requirePhysicalDevice: true,
    minBatteryPercent: config.devicePolicy.minBatteryPercent,
    allowChargingBelowMinimum: config.devicePolicy.allowChargingBelowMinimum,
    requireUnlocked: true,
    maximumThermalState: config.devicePolicy.maximumThermalState,
    display: copyDisplay(config.devicePolicy.display)
  };
  const scenarios = config.scenarios.map(normalizeScenario);
  const thresholds: Record<string, PerformanceMetricThreshold> = {};
  for (const [name, threshold] of Object.entries(config.thresholds)) {
    thresholds[name] = { maxRelativeRegression: threshold.maxRelativeRegression };
  }
  const baselines: Record<string, PerformanceBaseline> = {};
  for (const [id, baseline] of Object.entries(config.baselines)) {
    baselines[id] = {
      key: normalizeBaselineKey(baseline.key),
      metrics: copyNumberRecord(baseline.metrics)
    };
  }

  return deepFreeze({
    schemaVersion: 1,
    target,
    devicePolicy,
    scenarios,
    thresholds,
    baselines
  });
}

function normalizeScenario(scenario: ParsedPerformanceConfig['scenarios'][number]): PerformanceScenario {
  const capturePerfetto =
    scenario.capturePerfetto === undefined ? undefined : normalizePerfettoCapture(scenario.capturePerfetto);

  return {
    id: scenario.id,
    kind: scenario.kind,
    actions: scenario.actions.map(normalizeScenarioAction),
    ...(capturePerfetto === undefined ? {} : { capturePerfetto })
  };
}

function normalizeScenarioAction(
  action: ParsedPerformanceConfig['scenarios'][number]['actions'][number]
): ScenarioAction {
  switch (action.type) {
    case 'launch':
      return { type: 'launch', mode: action.mode, timeoutMs: action.timeoutMs };
    case 'waitForIdle':
      return { type: 'waitForIdle', timeoutMs: action.timeoutMs };
    case 'tap':
      return { type: 'tap', selector: copySelector(action.selector) };
    case 'typeText':
      return { type: 'typeText', selector: copySelector(action.selector), text: action.text };
    case 'swipe':
      return {
        type: 'swipe',
        selector: copySelector(action.selector),
        direction: action.direction,
        distance: action.distance,
        ...(action.durationMs === undefined ? {} : { durationMs: action.durationMs })
      };
  }
}

function normalizePerfettoCapture(
  capture: ParsedPerformanceConfig['scenarios'][number]['capturePerfetto']
): PerformancePerfettoCapture {
  if (capture === undefined) {
    throw new Error('Perfetto capture normalization requires a capture payload.');
  }

  return {
    durationMs: capture.durationMs,
    categories: [...capture.categories].sort(compareStrings)
  };
}

function normalizeBaselineKey(key: PerformanceBaselineKey): PerformanceBaselineKey {
  const target: Pick<PerformanceTarget, 'module' | 'variant'> = {
    module: key.target.module,
    variant: key.target.variant
  };
  const device: PerformanceDeviceFingerprint = {
    buildFingerprint: key.device.buildFingerprint,
    abi: key.device.abi,
    sdkInt: key.device.sdkInt,
    display: copyDisplay(key.device.display)
  };

  return {
    target,
    scenarioId: key.scenarioId,
    device,
    metricNames: [...key.metricNames].sort(compareStrings)
  };
}

function copyDisplay(display: PerformanceDisplay): PerformanceDisplay {
  return {
    widthPx: display.widthPx,
    heightPx: display.heightPx,
    ...(display.densityDpi === undefined ? {} : { densityDpi: display.densityDpi }),
    ...(display.refreshRateHz === undefined ? {} : { refreshRateHz: display.refreshRateHz })
  };
}

function copySelector(selector: UiSelector): UiSelector {
  return {
    ...(selector.resourceId === undefined ? {} : { resourceId: selector.resourceId }),
    ...(selector.contentDescription === undefined ? {} : { contentDescription: selector.contentDescription }),
    ...(selector.text === undefined ? {} : { text: selector.text }),
    ...(selector.className === undefined ? {} : { className: selector.className })
  };
}

function copyNumberRecord(input: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
  const copy: Record<string, number> = {};
  for (const [name, value] of Object.entries(input)) {
    copy[name] = value;
  }
  return copy;
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (isRecord(value)) {
    const canonical: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort(compareStrings)) {
      canonical[key] = canonicalize(value[key]);
    }
    return canonical;
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inspectConfigurationInput(input: unknown): string | null {
  const pending: unknown[] = [input];
  const visited = new WeakSet<object>();
  let inspectedEntryCount = 0;

  try {
    while (pending.length > 0) {
      const value = pending.pop();
      if (typeof value !== 'object' || value === null) {
        continue;
      }

      if (!isPlainJsonContainer(value)) {
        return 'Configuration must contain only plain JSON objects and arrays.';
      }

      if (visited.has(value)) {
        return 'Configuration must be acyclic JSON data.';
      }
      visited.add(value);

      inspectedEntryCount += 1;
      if (inspectedEntryCount > MAX_CONFIG_INPUT_NODES) {
        return `Configuration exceeds the ${MAX_CONFIG_INPUT_NODES}-node structural safety limit.`;
      }

      if (Array.isArray(value)) {
        if (value.length > MAX_CONFIG_INPUT_NODES) {
          return `Configuration exceeds the ${MAX_CONFIG_INPUT_NODES}-node structural safety limit.`;
        }

        for (let index = 0; index < value.length; index += 1) {
          if (!Object.prototype.hasOwnProperty.call(value, index)) {
            return 'Configuration must not contain sparse arrays.';
          }
        }
      }

      for (const key of Object.keys(value)) {
        inspectedEntryCount += 1;
        if (inspectedEntryCount > MAX_CONFIG_INPUT_NODES) {
          return `Configuration exceeds the ${MAX_CONFIG_INPUT_NODES}-node structural safety limit.`;
        }

        if (RESERVED_OBJECT_KEYS.has(key)) {
          return 'Configuration must not contain reserved object property names.';
        }

        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor === undefined || !('value' in descriptor)) {
          return 'Configuration must contain only JSON data properties.';
        }
        pending.push(descriptor.value);
      }
    }

    return null;
  } catch {
    return 'Configuration must be inspectable as plain JSON data.';
  }
}

function isPlainJsonContainer(value: object): boolean {
  return Array.isArray(value)
    ? Object.getPrototypeOf(value) === Array.prototype
    : Object.getPrototypeOf(value) === Object.prototype;
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length === 0 ? 'configuration' : issue.path.join('.');
      return `${path}: ${issue.message}`;
    })
    .join('\n');
}

function nodeErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }

  const code = Reflect.get(error, 'code');
  return typeof code === 'string' ? code : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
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

function deepFreeze<T>(value: T, visited = new WeakSet<object>()): T {
  if (typeof value !== 'object' || value === null || visited.has(value)) {
    return value;
  }

  visited.add(value);
  for (const nested of Object.values(value)) {
    deepFreeze(nested, visited);
  }
  return Object.freeze(value);
}
