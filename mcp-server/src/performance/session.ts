import { loadPerformanceConfig, type LoadPerformanceConfigResult } from './config.js';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareMeasurements } from './comparison.js';
import { qualifyDevice, type QualifyDeviceResult } from './deviceQualification.js';
import { inspectPerformanceProject } from './projectInspection.js';
import { buildBaselineProfileTask, buildMacrobenchmarkTask, findMacrobenchmarkReport, parseBaselineProfileOutput, parseMacrobenchmarkReport } from './benchmark.js';
import { capturePerfettoTrace, type CapturePerfettoTraceResult } from './perfetto.js';
import { createPerformanceSessionArtifacts, type CreatePerformanceSessionArtifactsResult } from './sessionArtifacts.js';
import { runCommand, type CommandOptions, type CommandResult } from '../shared/command.js';
import type { PerformanceBaselineKey, PerformanceConfig, PerformanceScenario, PerformanceTerminalStatus } from './types.js';

export interface RunPerformanceSessionInput {
  readonly cwd: string;
  readonly deviceId: string;
  readonly outputDir: string;
  readonly scenarioIds?: readonly string[];
}

export interface PerformanceScenarioSessionSummary {
  readonly scenarioId: string;
  readonly status: Exclude<PerformanceTerminalStatus, 'failed'>;
  readonly metrics: Readonly<Record<string, number>> | null;
  readonly baseline: unknown;
  readonly baselineKey: PerformanceBaselineKey | null;
}

export interface PerformanceSessionResult {
  readonly status: PerformanceTerminalStatus;
  readonly reason?: string;
  readonly lint: { readonly advisory: boolean; readonly attempted: boolean };
  readonly scenarios: readonly PerformanceScenarioSessionSummary[];
  readonly summaryPath?: string;
  readonly manifestPath?: string;
}

export interface PerformanceSessionDependencies {
  readonly inspectProject?: typeof inspectPerformanceProject;
  readonly loadConfig?: (cwd: string) => LoadPerformanceConfigResult;
  readonly qualifyDevice?: typeof qualifyDevice;
  readonly runCommand?: (file: string, args?: string[], options?: CommandOptions) => Promise<CommandResult>;
  readonly createArtifacts?: (input: { cwd: string; outputDir: string; sessionId: string }) => CreatePerformanceSessionArtifactsResult;
  readonly captureTrace?: typeof capturePerfettoTrace;
  readonly now?: () => number;
}

export async function runPerformanceSession(
  input: RunPerformanceSessionInput,
  dependencies: PerformanceSessionDependencies = {}
): Promise<PerformanceSessionResult> {
  const inspect = dependencies.inspectProject ?? inspectPerformanceProject;
  const project = inspect({ cwd: input.cwd });
  if (project.status !== 'recognized') {
    return blocked('The project must have a recognized performance configuration and benchmark chain before measurement.');
  }
  const loadConfig = dependencies.loadConfig ?? loadPerformanceConfig;
  const loaded = loadConfig(project.projectRoot);
  if (!loaded.ok || loaded.config === null) {
    return blocked('The recognized project no longer has a readable versioned performance configuration.');
  }
  const config = loaded.config;
  const scenarios = selectedScenarios(config, input.scenarioIds);
  if (scenarios === null) {
    return blocked('scenarioIds must select one or more unique scenario IDs declared in the reviewed configuration.');
  }
  const qualify = dependencies.qualifyDevice ?? qualifyDevice;
  const qualification = await qualify({ deviceId: input.deviceId, policy: config.devicePolicy });
  if (qualification.status === 'blocked') {
    return blocked('The explicitly selected device does not satisfy the physical-device policy.');
  }
  if (qualification.status === 'failed') {
    return failed('Device qualification command or parsing failed before a measurement could start.');
  }
  if (qualification.snapshot === null) {
    return failed('Device qualification returned no physical-device snapshot.');
  }

  const now = dependencies.now ?? Date.now;
  const artifactsResult = (dependencies.createArtifacts ?? createPerformanceSessionArtifacts)({
    cwd: project.projectRoot,
    outputDir: input.outputDir,
    sessionId: `performance-${now()}`
  });
  if (!artifactsResult.ok) {
    return failed('Unable to acquire the exclusive external session output directory.');
  }
  const artifacts = artifactsResult.artifacts;
  const runner = dependencies.runCommand ?? runCommand;
  const lint = await runLint(project.lintTask, project.projectRoot, runner, artifacts);
  const summaries: PerformanceScenarioSessionSummary[] = [];
  let hardFailure: string | null = null;

  for (const scenario of scenarios) {
    const task = buildMacrobenchmarkTask({ cwd: project.projectRoot, deviceId: input.deviceId, scenarioId: scenario.id });
    const startedAt = now();
    const command = await runner(task.file, [...task.args], { cwd: task.cwd, env: task.env, timeoutMs: 10 * 60_000 });
    artifacts.recordCommand(`macrobenchmark-${scenario.id}`, command);
    if (!command.ok) {
      hardFailure = `Macrobenchmark command failed for scenario ${scenario.id}.`;
      break;
    }
    const report = findMacrobenchmarkReport(project.projectRoot, startedAt);
    if (report === null) {
      summaries.push(Object.freeze({ scenarioId: scenario.id, status: 'inconclusive', metrics: null, baseline: null, baselineKey: null }));
      continue;
    }
    const copied = artifacts.copyEvidence(`macrobenchmark-${scenario.id}.json`, report);
    if (!copied.ok) {
      hardFailure = `Macrobenchmark report could not be copied to external evidence for scenario ${scenario.id}.`;
      break;
    }
    const parsed = parseMacrobenchmarkReport(copied.path);
    if (parsed === null) {
      summaries.push(Object.freeze({ scenarioId: scenario.id, status: 'inconclusive', metrics: null, baseline: null, baselineKey: null }));
      continue;
    }
    const baselineKey: PerformanceBaselineKey = {
      target: { module: config.target.module, variant: config.target.variant },
      scenarioId: scenario.id,
      device: qualification.snapshot.fingerprint,
      metricNames: Object.keys(parsed.metrics).sort(compareStrings)
    };
    const comparison = compareMeasurements({
      baselineKey,
      baselines: config.baselines,
      measurements: parsed.metrics,
      thresholds: config.thresholds,
      unstableMetricNames: parsed.unstableMetricNames
    });
    summaries.push(Object.freeze({
      scenarioId: scenario.id,
      status: comparison.status,
      metrics: Object.freeze({ ...parsed.metrics }),
      baseline: comparison.baseline,
      baselineKey
    }));
  }

  if (hardFailure === null) {
    for (const scenario of scenarios) {
      const profileTask = buildBaselineProfileTask({
        cwd: project.projectRoot,
        deviceId: input.deviceId,
        targetModule: config.target.module,
        variant: config.target.variant,
        scenarioId: scenario.id
      });
      const profile = await runner(profileTask.file, [...profileTask.args], { cwd: profileTask.cwd, env: profileTask.env, timeoutMs: 10 * 60_000 });
      artifacts.recordCommand(`baseline-profile-${scenario.id}`, profile);
      const profileEvidence = profile.ok ? parseBaselineProfileOutput(profile.stdout) : null;
      const profilePath = profileEvidence === null || profileEvidence.path === null
        ? null
        : safeBaselineProfilePath(project.projectRoot, profileEvidence.path);
      const copied = profilePath === null
        ? null
        : artifacts.copyEvidence(`baseline-profile-${scenario.id}.txt`, profilePath);
      if (!profile.ok || profileEvidence === null || !profileEvidence.generated || copied === null || !copied.ok) {
        hardFailure = `Baseline Profile generation did not produce explicit generation evidence for scenario ${scenario.id}.`;
        break;
      }
    }
  }

  const traces: CapturePerfettoTraceResult[] = [];
  if (hardFailure === null) {
    const capture = dependencies.captureTrace ?? capturePerfettoTrace;
    for (const scenario of scenarios.filter((value) => value.capturePerfetto !== undefined)) {
      const trace = await capture({
        cwd: project.projectRoot,
        deviceId: input.deviceId,
        packageName: config.target.applicationId,
        outputDir: artifacts.path,
        durationMs: scenario.capturePerfetto!.durationMs,
        categories: scenario.capturePerfetto!.categories,
        sessionId: `${artifacts.sessionId}-${scenario.id}`
      });
      traces.push(trace);
      if (trace.status !== 'captured') {
        hardFailure = `Perfetto capture did not complete for scenario ${scenario.id}.`;
        break;
      }
    }
  }

  const status = hardFailure === null ? aggregateStatus(summaries) : 'failed';
  const summary = {
    status,
    projectRoot: project.projectRoot,
    target: config.target,
    scenarios: summaries,
    baselineCandidates: summaries
      .filter((summary) => summary.status === 'passed' && summary.metrics !== null)
      .map((summary) => ({ scenarioId: summary.scenarioId, metrics: summary.metrics, baseline: summary.baseline, key: summary.baselineKey })),
    lint,
    traces: traces.map((trace) => trace.status === 'captured' ? { status: trace.status, tracePath: trace.tracePath, bytes: trace.bytes } : { status: trace.status }),
    ...(hardFailure === null ? {} : { failure: hardFailure })
  };
  const summaryWritten = artifacts.writeSummary(summary);
  const manifestWritten = artifacts.writeManifest({ status, lint, traceCount: traces.length });
  return Object.freeze({
    status,
    ...(hardFailure === null ? {} : { reason: hardFailure }),
    lint,
    scenarios: Object.freeze(summaries),
    ...(summaryWritten.ok ? { summaryPath: summaryWritten.path } : {}),
    ...(manifestWritten.ok ? { manifestPath: manifestWritten.path } : {})
  });
}

async function runLint(
  lintTask: string | null,
  cwd: string,
  runner: NonNullable<PerformanceSessionDependencies['runCommand']>,
  artifacts: { recordCommand(name: string, result: CommandResult): void }
): Promise<{ readonly advisory: boolean; readonly attempted: boolean }> {
  if (lintTask === null) {
    return Object.freeze({ advisory: false, attempted: false });
  }
  const result = await runner('./gradlew', [lintTask], { cwd, timeoutMs: 5 * 60_000 });
  artifacts.recordCommand('lint', result);
  return Object.freeze({ advisory: !result.ok, attempted: true });
}

function selectedScenarios(config: PerformanceConfig, requested: readonly string[] | undefined): readonly PerformanceScenario[] | null {
  if (requested === undefined) {
    return config.scenarios;
  }
  if (requested.length === 0 || new Set(requested).size !== requested.length || requested.some((id) => id.trim().length === 0 || id.trim() !== id)) {
    return null;
  }
  const byId = new Map(config.scenarios.map((scenario) => [scenario.id, scenario]));
  const selected = requested.map((id) => byId.get(id));
  return selected.some((scenario) => scenario === undefined) ? null : selected as readonly PerformanceScenario[];
}

function aggregateStatus(summaries: readonly PerformanceScenarioSessionSummary[]): PerformanceTerminalStatus {
  if (summaries.length === 0) return 'blocked';
  if (summaries.some((summary) => summary.status === 'blocked')) return 'blocked';
  if (summaries.some((summary) => summary.status === 'inconclusive')) return 'inconclusive';
  if (summaries.some((summary) => summary.status === 'regressed')) return 'regressed';
  return 'passed';
}

function blocked(reason: string): PerformanceSessionResult {
  return Object.freeze({ status: 'blocked' as const, reason, lint: Object.freeze({ advisory: false, attempted: false }), scenarios: Object.freeze([]) });
}

function failed(reason: string): PerformanceSessionResult {
  return Object.freeze({ status: 'failed' as const, reason, lint: Object.freeze({ advisory: false, attempted: false }), scenarios: Object.freeze([]) });
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function safeBaselineProfilePath(projectRoot: string, reportedPath: string): string | null {
  try {
    const candidate = reportedPath.startsWith('file:')
      ? fileURLToPath(reportedPath)
      : isAbsolute(reportedPath) ? reportedPath : resolve(projectRoot, reportedPath);
    const root = resolve(projectRoot);
    const normalized = resolve(candidate);
    const path = relative(root, normalized);
    if (path === '' || path.startsWith(`..${sep}`) || path === '..' || isAbsolute(path)) {
      return null;
    }
    const segments = path.split(sep);
    return segments.includes('build') ? normalized : null;
  } catch {
    return null;
  }
}
