import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface PerformanceGradleTask {
  readonly file: './gradlew';
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string>>;
}

export interface BuildMacrobenchmarkTaskInput {
  readonly cwd: string;
  readonly deviceId: string;
  readonly scenarioId: string;
}

export interface BuildBaselineProfileTaskInput {
  readonly cwd: string;
  readonly deviceId: string;
  readonly targetModule: string;
  readonly variant: string;
  readonly scenarioId: string;
}

export interface ParsedMacrobenchmarkOutput {
  readonly metrics: Readonly<Record<string, number>>;
  readonly unstableMetricNames: readonly string[];
}

export interface ParsedBaselineProfileOutput {
  readonly generated: boolean;
  readonly path: string | null;
}

export function buildMacrobenchmarkTask(input: BuildMacrobenchmarkTaskInput): PerformanceGradleTask {
  const cwd = requireAbsoluteDirectory(input.cwd, 'cwd');
  requireNonBlank(input.deviceId, 'deviceId');
  requireNonBlank(input.scenarioId, 'scenarioId');
  return Object.freeze({
    file: './gradlew' as const,
    args: Object.freeze([
      ':performance-benchmark:connectedReleaseAndroidTest',
      `-Pandroid.testInstrumentationRunnerArguments.androidbuildmcpScenarioId=${input.scenarioId}`,
      '-Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.enabledRules=Macrobenchmark'
    ]),
    cwd,
    env: Object.freeze({ ANDROID_SERIAL: input.deviceId })
  });
}

export function buildBaselineProfileTask(input: BuildBaselineProfileTaskInput): PerformanceGradleTask {
  const cwd = requireAbsoluteDirectory(input.cwd, 'cwd');
  requireNonBlank(input.deviceId, 'deviceId');
  const targetModule = normalizeModule(input.targetModule);
  const variant = normalizeVariant(input.variant);
  requireSafeScenarioId(input.scenarioId);
  return Object.freeze({
    file: './gradlew' as const,
    args: Object.freeze([
      `${targetModule}:generate${variant}BaselineProfile`,
      `-Pandroid.testInstrumentationRunnerArguments.androidbuildmcpScenarioId=${input.scenarioId}`,
      '-Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.enabledRules=BaselineProfile'
    ]),
    cwd,
    env: Object.freeze({ ANDROID_SERIAL: input.deviceId })
  });
}

export function parseMacrobenchmarkOutput(output: string): ParsedMacrobenchmarkOutput | null {
  const trimmed = output.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const metrics = parsedMetrics(parsed);
    return metrics === null ? null : Object.freeze({ metrics, unstableMetricNames: Object.freeze([]) });
  } catch {
    return parseKeyValueMetrics(trimmed);
  }
}

export function parseBaselineProfileOutput(output: string): ParsedBaselineProfileOutput {
  const match = /(?:Generated baseline profile at|Baseline profile generated at)\s+([^\s]+)/i.exec(output);
  return Object.freeze({ generated: match !== null, path: match?.[1] ?? null });
}

function parsedMetrics(value: unknown): Readonly<Record<string, number>> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.benchmarks)) {
    if (record.benchmarks.length !== 1) {
      return null;
    }
    return parsedMetrics(record.benchmarks[0]);
  }
  const metrics = record.metrics;
  if (metrics === null || typeof metrics !== 'object' || Array.isArray(metrics)) {
    return null;
  }
  const entries = Object.entries(metrics as Record<string, unknown>);
  const normalizedEntries = entries.map(([name, metric]) => [name, metricValue(metric)] as const);
  if (normalizedEntries.length === 0 || normalizedEntries.some(([name, metric]) => !isMetricName(name) || metric === null)) {
    return null;
  }
  return Object.freeze(Object.fromEntries(normalizedEntries.sort(([left], [right]) => compareStrings(left, right))) as Record<string, number>);
}

/** Finds exactly one fresh host-side JSON report emitted by the owned benchmark module. */
export function findMacrobenchmarkReport(cwd: string, modifiedAfterMs: number): string | null {
  const root = requireAbsoluteDirectory(cwd, 'cwd');
  if (!Number.isSafeInteger(modifiedAfterMs) || modifiedAfterMs < 0) {
    throw new Error('modifiedAfterMs must be a nonnegative safe integer.');
  }
  const reportsRoot = join(root, 'performance-benchmark', 'build', 'outputs', 'connected_android_test_additional_output');
  const candidates = walkRegularJsonFiles(reportsRoot, root)
    .filter((path) => statSync(path).mtimeMs >= modifiedAfterMs)
    .sort(compareStrings);
  return candidates.length === 1 ? candidates[0]! : null;
}

export function parseMacrobenchmarkReport(path: string): ParsedMacrobenchmarkOutput | null {
  try {
    const file = lstatSync(path);
    if (!file.isFile() || file.isSymbolicLink()) return null;
    return parseMacrobenchmarkOutput(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function walkRegularJsonFiles(root: string, projectRoot: string): string[] {
  try {
    const rootStat = lstatSync(root);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return [];
  } catch {
    return [];
  }
  const found: string[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const candidate = join(directory, entry.name);
      if (!isInside(projectRoot, candidate) || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        pending.push(candidate);
      } else if (entry.isFile() && entry.name.endsWith('-benchmarkData.json')) {
        found.push(candidate);
      }
    }
  }
  return found;
}

function parseKeyValueMetrics(output: string): ParsedMacrobenchmarkOutput | null {
  const metrics = new Map<string, number>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^([A-Za-z][A-Za-z0-9_.-]{0,127})=([0-9]+(?:\.[0-9]+)?)$/.exec(line.trim());
    if (match === null) {
      continue;
    }
    const name = match[1]!;
    const value = Number(match[2]);
    if (!Number.isFinite(value) || value < 0 || metrics.has(name)) {
      return null;
    }
    metrics.set(name, value);
  }
  if (metrics.size === 0) {
    return null;
  }
  return Object.freeze({
    metrics: Object.freeze(Object.fromEntries([...metrics.entries()].sort(([left], [right]) => compareStrings(left, right)))),
    unstableMetricNames: Object.freeze([])
  });
}

function requireAbsoluteDirectory(value: string, name: string): string {
  if (!isAbsolute(value) || value.trim() !== value) {
    throw new Error(`${name} must be an absolute nonblank path.`);
  }
  return resolve(value);
}

function requireNonBlank(value: string, name: string): void {
  if (value.trim().length === 0 || value.trim() !== value) {
    throw new Error(`${name} must be an explicit nonblank value.`);
  }
}

function requireSafeScenarioId(value: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    throw new Error('scenarioId must be a safe Gradle and artifact identifier.');
  }
}

function normalizeModule(value: string): string {
  requireNonBlank(value, 'targetModule');
  if (!/^:[A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*$/.test(value)) {
    throw new Error('targetModule must be a static Gradle project path.');
  }
  return value;
}

function normalizeVariant(value: string): string {
  requireNonBlank(value, 'variant');
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(value)) {
    throw new Error('variant must be a simple Gradle variant name.');
  }
  return `${value[0]!.toUpperCase()}${value.slice(1)}`;
}

function isMetricName(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(value);
}

function isFiniteMetric(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function metricValue(value: unknown): number | null {
  if (isFiniteMetric(value)) return value;
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const median = (value as Record<string, unknown>).median;
    return isFiniteMetric(median) ? median : null;
  }
  return null;
}

function isInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path !== '' && !path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path);
}
