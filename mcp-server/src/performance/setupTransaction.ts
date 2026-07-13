import { dirname, resolve } from 'node:path';
import {
  consumePerformanceSetupPlan,
  type PerformanceSetupChange,
  type PerformanceSetupPlan
} from './setupPlan.js';
import {
  createPerformanceSetupDirectory,
  discardPerformanceSetupStage,
  promotePerformanceSetupStage,
  removePerformanceSetupOwnedDirectory,
  removePerformanceSetupOwnedFile,
  samePerformanceSetupSnapshot,
  snapshotPerformanceSetupPath,
  stagePerformanceSetupFile,
  type PerformanceSetupDirectory,
  type PerformanceSetupPromotion,
  type PerformanceSetupStage
} from '../project/performanceSetupFs.js';
import type { ExistingPerformancePathSnapshot, PerformancePathSnapshot } from '../project/performanceGradle.js';

export interface ApplyPerformanceSetupInput {
  readonly cwd: string;
  readonly confirmationToken: string;
}

export interface PerformanceSetupTransactionDependencies {
  readonly now?: () => number;
  /** Test-only deterministic hook; production callers do not supply it. */
  readonly beforePromotion?: (path: string) => void;
}

export interface PerformanceSetupApplied {
  readonly status: 'applied';
  readonly paths: readonly string[];
}

export interface PerformanceSetupBlocked {
  readonly status: 'blocked';
  readonly classification: 'PERFORMANCE_CONFIRMATION_EXPIRED' | 'PERFORMANCE_SETUP_CONFLICT';
  readonly reason: string;
  readonly paths: readonly string[];
  readonly recoveryActions: readonly string[];
}

export interface PerformanceSetupFailed {
  readonly status: 'failed';
  readonly reason: string;
  readonly paths: readonly string[];
  readonly recoveryActions: readonly string[];
}

export type ApplyPerformanceSetupResult = PerformanceSetupApplied | PerformanceSetupBlocked | PerformanceSetupFailed;

interface PromotedFile {
  readonly change: Extract<PerformanceSetupChange, { readonly operation: 'patchFile' | 'createFile' }>;
  readonly promotion: PerformanceSetupPromotion;
}

/**
 * Applies only a plan issued by this process. The confirmation record is
 * consumed before inspection so a stale or mismatched request cannot be
 * replayed. Every source preimage is validated before the first write; every
 * staged/promotion operation then validates its own no-follow preimage again.
 */
export function applyPerformanceSetup(
  input: ApplyPerformanceSetupInput,
  dependencies: PerformanceSetupTransactionDependencies = {}
): ApplyPerformanceSetupResult {
  const consumed = consumePerformanceSetupPlan(input, { now: dependencies.now });
  if (consumed.status !== 'ready') {
    return Object.freeze({
      status: 'blocked' as const,
      classification: consumed.classification,
      reason: consumed.reason,
      paths: Object.freeze([]),
      recoveryActions: Object.freeze([])
    });
  }

  const plan = consumed.plan;
  const root = resolve(input.cwd);
  const expectedRoot = rootSnapshotFor(plan);
  const recoveryActions: string[] = [];
  const stages: PerformanceSetupStage[] = [];
  const createdDirectories: PerformanceSetupDirectory[] = [];
  const promotedFiles: PromotedFile[] = [];

  try {
    verifyPlanSnapshots(plan, new Set());
    const parentSnapshots = initialParentSnapshots(plan);
    for (const change of directoryChanges(plan)) {
      verifyRequiredInputs(plan, createdDirectories, stages, promotedFiles);
      const expectedParent = parentSnapshotFor(change.path, parentSnapshots, createdDirectories);
      const created = createPerformanceSetupDirectory({ root, path: change.path, expectedRoot, expectedParent });
      createdDirectories.push(created);
    }

    for (const change of fileChanges(plan)) {
      verifyRequiredInputs(plan, createdDirectories, stages, promotedFiles);
      const expectedParent = parentSnapshotFor(change.path, parentSnapshots, createdDirectories);
      const stage = stagePerformanceSetupFile({
        root,
        path: change.path,
        expected: change.snapshot,
        expectedRoot,
        expectedParent,
        contents: change.after
      });
      stages.push(stage);
    }

    const promotions = orderedPromotions(plan, stages);
    for (const { change, stage } of promotions) {
      verifyRequiredInputs(plan, createdDirectories, stages, promotedFiles);
      dependencies.beforePromotion?.(change.path);
      const promotion = promotePerformanceSetupStage({ root, stage });
      promotedFiles.push({ change, promotion });
    }

    return Object.freeze({ status: 'applied' as const, paths: Object.freeze([...plan.paths]) });
  } catch (error: unknown) {
    const rollback = rollbackTransaction(root, stages, promotedFiles, createdDirectories, plan, expectedRoot);
    recoveryActions.push(...rollback);
    const code = errorCode(error);
    if (isConflictCode(code)) {
      return Object.freeze({
        status: 'blocked' as const,
        classification: 'PERFORMANCE_SETUP_CONFLICT' as const,
        reason: `The reviewed performance setup plan is stale or unsafe (${code}); no unproven path was overwritten.`,
        paths: Object.freeze(promotedFiles.map((entry) => entry.change.path).sort(compareStrings)),
        recoveryActions: Object.freeze(recoveryActions)
      });
    }
    return Object.freeze({
      status: 'failed' as const,
      reason: `Performance setup transaction failed safely (${code}).`,
      paths: Object.freeze(promotedFiles.map((entry) => entry.change.path).sort(compareStrings)),
      recoveryActions: Object.freeze(recoveryActions)
    });
  }
}

function verifyPlanSnapshots(plan: PerformanceSetupPlan, ignore: ReadonlySet<string>): void {
  for (const expected of plan.snapshots) {
    if (ignore.has(expected.path)) {
      continue;
    }
    const actual = snapshotPerformanceSetupPath(plan.cwd, expected.path);
    if (!samePerformanceSetupSnapshot(expected, actual)) {
      throw setupError('STALE_PATH', `Planned snapshot changed: ${expected.path}`);
    }
  }
}

/**
 * Recheck all still-unmodified source snapshots before each staged write or
 * promotion. A directory's byte-size legitimately changes once this same
 * invocation has created a child/temp file, so only those invocation-touched
 * ancestor snapshots are excluded; target leaves are never excluded until they
 * themselves have been promoted and are rechecked by the adapter postimage.
 */
function verifyRequiredInputs(
  plan: PerformanceSetupPlan,
  directories: readonly PerformanceSetupDirectory[],
  stages: readonly PerformanceSetupStage[],
  promoted: readonly PromotedFile[]
): void {
  const touched = new Set<string>();
  for (const directory of directories) {
    addTouchedAncestors(plan, touched, directory.path);
  }
  for (const stage of stages) {
    addTouchedAncestors(plan, touched, stage.temporaryPath);
  }
  for (const file of promoted) {
    addTouchedAncestors(plan, touched, file.change.path);
  }
  verifyPlanSnapshots(plan, touched);
}

function addTouchedAncestors(plan: PerformanceSetupPlan, touched: Set<string>, path: string): void {
  for (const snapshot of plan.snapshots) {
    if (!snapshot.exists || snapshot.kind !== 'directory') {
      continue;
    }
    if (path === snapshot.path || path.startsWith(`${snapshot.path}/`)) {
      touched.add(snapshot.path);
    }
  }
  if (plan.snapshots.some((snapshot) => snapshot.path === path)) {
    touched.add(path);
  }
}

function initialParentSnapshots(plan: PerformanceSetupPlan): ReadonlyMap<string, ExistingPerformancePathSnapshot> {
  const parents = new Map<string, ExistingPerformancePathSnapshot>();
  for (const snapshot of plan.snapshots) {
    if (snapshot.exists && snapshot.kind === 'directory') {
      parents.set(snapshot.path, snapshot);
    }
  }
  return parents;
}

function rootSnapshotFor(plan: PerformanceSetupPlan): ExistingPerformancePathSnapshot {
  const root = plan.snapshots.find((snapshot): snapshot is ExistingPerformancePathSnapshot =>
    snapshot.path === plan.cwd && snapshot.exists && snapshot.kind === 'directory'
  );
  if (root === undefined) {
    throw setupError('MISSING_ROOT_SNAPSHOT', 'The plan lacks its canonical project-root identity snapshot.');
  }
  return root;
}

function parentSnapshotFor(
  path: string,
  initial: ReadonlyMap<string, ExistingPerformancePathSnapshot>,
  created: readonly PerformanceSetupDirectory[]
): ExistingPerformancePathSnapshot {
  const parent = dirname(path);
  const invocationOwned = [...created].reverse().find((directory) => directory.path === parent);
  if (invocationOwned !== undefined) {
    return invocationOwned.snapshot;
  }
  const expected = initial.get(parent);
  if (expected === undefined) {
    throw setupError('MISSING_PARENT_SNAPSHOT', `The plan lacks a protected parent snapshot for ${path}.`);
  }
  return expected;
}

function directoryChanges(plan: PerformanceSetupPlan): readonly Extract<PerformanceSetupChange, { readonly operation: 'createDirectory' }>[] {
  return plan.changes
    .filter((change): change is Extract<PerformanceSetupChange, { readonly operation: 'createDirectory' }> => change.operation === 'createDirectory')
    .sort((left, right) => depth(left.path) - depth(right.path) || compareStrings(left.path, right.path));
}

function fileChanges(plan: PerformanceSetupPlan): readonly Extract<PerformanceSetupChange, { readonly operation: 'patchFile' | 'createFile' }>[] {
  return plan.changes
    .filter((change): change is Extract<PerformanceSetupChange, { readonly operation: 'patchFile' | 'createFile' }> => change.operation !== 'createDirectory')
    .sort((left, right) => compareStrings(left.path, right.path));
}

function orderedPromotions(
  plan: PerformanceSetupPlan,
  stages: readonly PerformanceSetupStage[]
): readonly { readonly change: Extract<PerformanceSetupChange, { readonly operation: 'patchFile' | 'createFile' }>; readonly stage: PerformanceSetupStage }[] {
  const byPath = new Map(stages.map((stage) => [stage.path, stage]));
  return fileChanges(plan)
    .map((change) => {
      const stage = byPath.get(change.path);
      if (stage === undefined) {
        throw setupError('MISSING_STAGE', `No staged postimage exists for ${change.path}.`);
      }
      return { change, stage };
    })
    .sort((left, right) => {
      const rank = (change: PerformanceSetupChange): number => change.operation === 'createFile' ? 0 : 1;
      return rank(left.change) - rank(right.change) || compareStrings(left.change.path, right.change.path);
    });
}

function rollbackTransaction(
  root: string,
  stages: readonly PerformanceSetupStage[],
  promoted: readonly PromotedFile[],
  directories: readonly PerformanceSetupDirectory[],
  plan: PerformanceSetupPlan,
  expectedRoot: ExistingPerformancePathSnapshot
): readonly string[] {
  const actions: string[] = [];
  const promotedPaths = new Set(promoted.map((entry) => entry.change.path));
  for (const stage of stages) {
    if (promotedPaths.has(stage.path)) {
      continue;
    }
    try {
      if (!discardPerformanceSetupStage({ root, stage })) {
        actions.push(`Preserved an unproven staged temporary file at ${stage.temporaryPath}.`);
      }
    } catch {
      actions.push(`Preserved an unproven staged temporary file at ${stage.temporaryPath}.`);
    }
  }

  const initialParents = initialParentSnapshots(plan);
  for (const entry of [...promoted].reverse()) {
    const { change, promotion } = entry;
    const expectedParent = parentSnapshotForRollback(change.path, initialParents, directories, actions);
    if (expectedParent === null) {
      continue;
    }
    if (change.operation === 'createFile') {
      try {
        if (!removePerformanceSetupOwnedFile({ root, path: change.path, expectedRoot, expected: promotion.after, expectedParent })) {
          actions.push(`Preserved ${change.path} because its invocation-owned postimage could no longer be proven.`);
        }
      } catch {
        actions.push(`Preserved ${change.path} because its invocation-owned postimage could no longer be proven.`);
      }
      continue;
    }
    try {
      const current = snapshotPerformanceSetupPath(root, change.path);
      if (!samePerformanceSetupSnapshot(current, promotion.after)) {
        actions.push(`Preserved ${change.path} because its postimage changed before rollback.`);
        continue;
      }
      const restoreStage = stagePerformanceSetupFile({
        root,
        path: change.path,
        expected: promotion.after,
        expectedRoot,
        expectedParent,
        contents: change.before
      });
      promotePerformanceSetupStage({ root, stage: restoreStage });
    } catch {
      actions.push(`Preserved ${change.path} because its postimage could not be safely restored.`);
    }
  }

  for (const directory of [...directories].reverse()) {
    const expectedParent = parentSnapshotForRollback(directory.path, initialParents, directories, actions);
    if (expectedParent === null) {
      continue;
    }
    try {
      if (!removePerformanceSetupOwnedDirectory({ root, path: directory.path, expectedRoot, expected: directory.snapshot, expectedParent })) {
        actions.push(`Preserved ${directory.path} because it is non-empty or no longer provably invocation-owned.`);
      }
    } catch {
      actions.push(`Preserved ${directory.path} because it is no longer provably invocation-owned.`);
    }
  }
  return actions;
}

function parentSnapshotForRollback(
  path: string,
  initial: ReadonlyMap<string, ExistingPerformancePathSnapshot>,
  directories: readonly PerformanceSetupDirectory[],
  actions: string[]
): ExistingPerformancePathSnapshot | null {
  try {
    return parentSnapshotFor(path, initial, directories);
  } catch {
    actions.push(`Preserved ${path} because its parent directory identity could not be proven during rollback.`);
    return null;
  }
}

function depth(path: string): number {
  return path.split('/').filter(Boolean).length;
}

function isConflictCode(code: string): boolean {
  return [
    'STALE_PATH',
    'SYMLINK_REJECTED',
    'UNSAFE_PATH_KIND',
    'COLLISION',
    'MISSING_PARENT_SNAPSHOT',
    'SETUP_PATH_ALREADY_EXISTS',
    'INCONSISTENT_SNAPSHOT'
  ].includes(code);
}

function setupError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  if (error instanceof Error) {
    const match = /^([A-Z_]+):/.exec(error.message);
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return 'SETUP_TRANSACTION_FAILED';
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
