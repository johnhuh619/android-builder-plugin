import { inspectPerformanceProject } from '../performance/projectInspection.js';
import { planPerformanceSetup, type PlanPerformanceSetupInput } from '../performance/setupPlan.js';
import { applyPerformanceSetup } from '../performance/setupTransaction.js';
import { runPerformanceSession, type RunPerformanceSessionInput } from '../performance/session.js';
import { capturePerfettoTrace, type CapturePerfettoTraceInput } from '../performance/perfetto.js';
import { updatePerformanceBaseline, type UpdatePerformanceBaselineInput } from '../performance/baselineUpdate.js';
import { jsonText, type JsonTextContent } from './handlers.js';

export interface PerformanceHandlerDependencies {
  readonly inspect?: typeof inspectPerformanceProject;
  readonly plan?: typeof planPerformanceSetup;
  readonly apply?: typeof applyPerformanceSetup;
  readonly run?: typeof runPerformanceSession;
  readonly capture?: typeof capturePerfettoTrace;
  readonly updateBaseline?: typeof updatePerformanceBaseline;
}

export function handleInspectPerformanceProject(
  input: { cwd: string },
  dependencies: PerformanceHandlerDependencies = {}
): JsonTextContent {
  return jsonText((dependencies.inspect ?? inspectPerformanceProject)({ cwd: input.cwd }));
}

export function handlePlanPerformanceSetup(
  input: PlanPerformanceSetupInput,
  dependencies: PerformanceHandlerDependencies = {}
): JsonTextContent {
  return jsonText((dependencies.plan ?? planPerformanceSetup)(input));
}

export function handleApplyPerformanceSetup(
  input: { cwd: string; confirmationToken: string },
  dependencies: PerformanceHandlerDependencies = {}
): JsonTextContent {
  return jsonText((dependencies.apply ?? applyPerformanceSetup)(input));
}

export async function handleRunPerformanceSession(
  input: RunPerformanceSessionInput,
  dependencies: PerformanceHandlerDependencies = {}
): Promise<JsonTextContent> {
  return jsonText(await (dependencies.run ?? runPerformanceSession)(input));
}

export async function handleCapturePerfettoTrace(
  input: CapturePerfettoTraceInput,
  dependencies: PerformanceHandlerDependencies = {}
): Promise<JsonTextContent> {
  return jsonText(await (dependencies.capture ?? capturePerfettoTrace)(input));
}

export function handleUpdatePerformanceBaseline(
  input: UpdatePerformanceBaselineInput,
  dependencies: PerformanceHandlerDependencies = {}
): JsonTextContent {
  return jsonText((dependencies.updateBaseline ?? updatePerformanceBaseline)(input));
}
