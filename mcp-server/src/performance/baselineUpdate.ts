import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { baselineKeyId, loadPerformanceConfig, parsePerformanceConfig, PERFORMANCE_CONFIG_RELATIVE_PATH } from './config.js';
import type { PerformanceBaselineKey } from './types.js';

export interface UpdatePerformanceBaselineInput {
  readonly cwd: string;
  readonly summaryPath: string;
  readonly confirmationToken?: string;
}

export type UpdatePerformanceBaselineResult =
  | {
      readonly status: 'manual_required';
      readonly classification: 'PERFORMANCE_SETUP_CONFLICT';
      readonly reason: string;
      readonly path: string;
      readonly before: string;
      readonly after: string;
      readonly nextActions: readonly string[];
    }
  | { readonly status: 'blocked'; readonly classification: 'PERFORMANCE_CONFIG_INVALID' | 'PERFORMANCE_SETUP_CONFLICT'; readonly reason: string; readonly nextActions: readonly string[] };

/**
 * Existing config replacement has the same final-leaf CAS limitation as Gradle
 * patching. Return a precise reviewable config patch instead of risking a
 * pathname check-then-write overwrite.
 */
export function updatePerformanceBaseline(input: UpdatePerformanceBaselineInput): UpdatePerformanceBaselineResult {
  const cwd = resolve(input.cwd);
  if (!isAbsolute(input.cwd) || !isAbsolute(input.summaryPath) || isInsideOrSame(cwd, resolve(input.summaryPath))) {
    return blocked('PERFORMANCE_SETUP_CONFLICT', 'summaryPath must be an absolute external session summary outside the project root.');
  }
  if (input.confirmationToken !== undefined) {
    return blocked('PERFORMANCE_SETUP_CONFLICT', 'Automatic baseline replacement is unavailable because this runtime has no final-leaf identity conditional write primitive.');
  }
  const loaded = loadPerformanceConfig(cwd);
  if (!loaded.ok || loaded.config === null) {
    return blocked('PERFORMANCE_CONFIG_INVALID', 'A valid versioned performance configuration is required before preparing a baseline update.');
  }
  let summary: unknown;
  let before: string;
  try {
    summary = JSON.parse(readFileSync(input.summaryPath, 'utf8')) as unknown;
    before = readFileSync(resolve(cwd, PERFORMANCE_CONFIG_RELATIVE_PATH), 'utf8');
  } catch (error: unknown) {
    return blocked('PERFORMANCE_CONFIG_INVALID', error instanceof Error ? error.message : String(error));
  }
  const candidates = extractCandidates(summary);
  if (candidates === null || candidates.length === 0) {
    return blocked('PERFORMANCE_SETUP_CONFLICT', 'Only a passed session with one or more compatible missing-baseline candidates may prepare a baseline update.');
  }
  const baselines: Record<string, unknown> = { ...loaded.config.baselines };
  for (const candidate of candidates) {
    const id = baselineKeyId(candidate.key);
    if (loaded.config.baselines[id] !== undefined) {
      return blocked('PERFORMANCE_SETUP_CONFLICT', 'The session attempts to replace an existing reviewed baseline; request a new comparison instead.');
    }
    baselines[id] = { key: candidate.key, metrics: candidate.metrics };
  }
  const next = {
    ...loaded.config,
    baselines
  };
  const parsed = parsePerformanceConfig(next);
  if (!parsed.ok) {
    return blocked('PERFORMANCE_CONFIG_INVALID', 'The candidate summary could not produce a schema-valid baseline update.');
  }
  return Object.freeze({
    status: 'manual_required' as const,
    classification: 'PERFORMANCE_SETUP_CONFLICT' as const,
    reason: 'The reviewed baseline update changes an existing config file and must be applied manually to avoid unsafe final-leaf overwrite races.',
    path: resolve(cwd, PERFORMANCE_CONFIG_RELATIVE_PATH),
    before,
    after: `${JSON.stringify(parsed.config, null, 2)}\n`,
    nextActions: Object.freeze([
      'Review the exact before/after config patch and apply it through a trusted manual workflow.',
      'Re-run the performance session after the reviewed baseline is committed; no automatic baseline write was attempted.'
    ])
  });
}

interface BaselineCandidate {
  readonly key: PerformanceBaselineKey;
  readonly metrics: Readonly<Record<string, number>>;
}

function extractCandidates(summary: unknown): readonly BaselineCandidate[] | null {
  if (summary === null || typeof summary !== 'object' || Array.isArray(summary)) return null;
  const record = summary as Record<string, unknown>;
  if (record.status !== 'passed' || !Array.isArray(record.baselineCandidates)) return null;
  const candidates: BaselineCandidate[] = [];
  for (const value of record.baselineCandidates) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const candidate = value as Record<string, unknown>;
    const baseline = candidate.baseline as { state?: unknown } | null;
    if (baseline?.state !== 'missing' || !isKey(candidate.key) || !isMetrics(candidate.metrics)) return null;
    candidates.push({ key: candidate.key, metrics: candidate.metrics });
  }
  return candidates;
}

function isKey(value: unknown): value is PerformanceBaselineKey {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    'target' in value && 'scenarioId' in value && 'device' in value && 'metricNames' in value;
}

function isMetrics(value: unknown): value is Readonly<Record<string, number>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length > 0 && Object.values(value as Record<string, unknown>).every((metric) => typeof metric === 'number' && Number.isFinite(metric) && metric >= 0);
}

function blocked(
  classification: 'PERFORMANCE_CONFIG_INVALID' | 'PERFORMANCE_SETUP_CONFLICT',
  reason: string
): UpdatePerformanceBaselineResult {
  return Object.freeze({ status: 'blocked' as const, classification, reason, nextActions: Object.freeze(['Inspect the external passed-session summary and request a fresh reviewed baseline update.']) });
}

function isInsideOrSame(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}
