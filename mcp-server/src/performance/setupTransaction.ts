import { dirname, resolve } from 'node:path';
import {
  consumePerformanceSetupPlan,
  type PerformanceSetupChange,
  type PerformanceSetupPlan
} from './setupPlan.js';
import {
  createPerformanceSetupDirectory,
  createPerformanceSetupFile,
  samePerformanceSetupSnapshot,
  snapshotPerformanceSetupPath,
  type PerformanceSetupDirectory,
  type PerformanceSetupPromotion
} from '../project/performanceSetupFs.js';
import type { ExistingPerformancePathSnapshot, PerformancePathSnapshot } from '../project/performanceGradle.js';

export interface ApplyPerformanceSetupInput {
  readonly cwd: string;
  readonly confirmationToken: string;
}

export interface PerformanceSetupTransactionDependencies {
  readonly now?: () => number;
  /** Test-only deterministic hook before an O_EXCL create; production callers do not supply it. */
  readonly beforeCreate?: (path: string) => void;
  /** Test-only deterministic hook after an O_EXCL create; production callers do not supply it. */
  readonly afterCreate?: (path: string) => void;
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

interface CreatedFile {
  readonly change: Extract<PerformanceSetupChange, { readonly operation: 'createFile' }>;
  readonly promotion: PerformanceSetupPromotion;
}

/**
 * Applies only a plan issued by this process. Existing-file patches are never
 * attempted: Node/POSIX exposes no final-leaf identity conditional replacement
 * or deletion primitive. A future create-only plan can use O_EXCL safely and
 * is revalidated before every later creation and before returning applied.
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
  const unsupportedPatches = plan.changes.filter(
    (change): change is Extract<PerformanceSetupChange, { readonly operation: 'patchFile' }> => change.operation === 'patchFile'
  );
  if (unsupportedPatches.length > 0) {
    return Object.freeze({
      status: 'blocked' as const,
      classification: 'PERFORMANCE_SETUP_CONFLICT' as const,
      reason: 'Automatic performance setup refuses existing-file patches because final-leaf identity-conditional replacement is unavailable.',
      paths: Object.freeze([]),
      recoveryActions: Object.freeze([
        'Review the exact manual patch preview instead; no project paths were mutated.',
        ...unsupportedPatches.map((change) => `Manual patch required: ${change.path}`)
      ])
    });
  }

  const root = resolve(input.cwd);
  const expectedRoot = rootSnapshotFor(plan);
  const createdDirectories: PerformanceSetupDirectory[] = [];
  const createdFiles: CreatedFile[] = [];

  try {
    verifyPlanSnapshots(plan, new Set());
    const parentSnapshots = initialParentSnapshots(plan);
    for (const change of directoryChanges(plan)) {
      verifyRequiredInputs(plan, createdDirectories, createdFiles);
      const expectedParent = parentSnapshotFor(change.path, parentSnapshots, createdDirectories);
      const created = createPerformanceSetupDirectory({ root, path: change.path, expectedRoot, expectedParent });
      createdDirectories.push(created);
    }

    for (const change of fileChanges(plan)) {
      dependencies.beforeCreate?.(change.path);
      verifyRequiredInputs(plan, createdDirectories, createdFiles);
      const expectedParent = parentSnapshotFor(change.path, parentSnapshots, createdDirectories);
      const promotion = createPerformanceSetupFile({
        root,
        path: change.path,
        expected: change.snapshot,
        expectedRoot,
        expectedParent,
        contents: change.after
      });
      createdFiles.push({ change, promotion });
      dependencies.afterCreate?.(change.path);
    }

    verifyRequiredInputs(plan, createdDirectories, createdFiles);
    verifyInvocationPostimages(root, expectedRoot, createdDirectories, createdFiles);
    return Object.freeze({ status: 'applied' as const, paths: Object.freeze([...plan.paths]) });
  } catch (error: unknown) {
    const recoveryActions = rollbackTransaction(createdFiles, createdDirectories);
    const code = errorCode(error);
    if (isConflictCode(code)) {
      return Object.freeze({
        status: 'blocked' as const,
        classification: 'PERFORMANCE_SETUP_CONFLICT' as const,
        reason: `The reviewed performance setup plan is stale or unsafe (${code}); no unproven path was overwritten.`,
        paths: Object.freeze(createdFiles.map((entry) => entry.change.path).sort(compareStrings)),
        recoveryActions: Object.freeze(recoveryActions)
      });
    }
    return Object.freeze({
      status: 'failed' as const,
      reason: `Performance setup transaction failed safely (${code}).`,
      paths: Object.freeze(createdFiles.map((entry) => entry.change.path).sort(compareStrings)),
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

function verifyRequiredInputs(
  plan: PerformanceSetupPlan,
  directories: readonly PerformanceSetupDirectory[],
  createdFiles: readonly CreatedFile[]
): void {
  const touched = new Set<string>();
  for (const directory of directories) {
    addTouchedAncestors(plan, touched, directory.path);
  }
  for (const file of createdFiles) {
    addTouchedAncestors(plan, touched, file.change.path);
  }
  verifyPlanSnapshots(plan, touched);
  verifyCreatedDirectoryIdentities(plan.cwd, directories);
  verifyCreatedFilePostimages(plan.cwd, createdFiles);
}

/** Recheck every prior O_EXCL postimage immediately before each next create and before success. */
function verifyCreatedDirectoryIdentities(root: string, directories: readonly PerformanceSetupDirectory[]): void {
  for (const directory of directories) {
    assertDirectoryIdentity(root, directory.snapshot, 'Invocation-owned directory');
  }
}

function verifyCreatedFilePostimages(root: string, createdFiles: readonly CreatedFile[]): void {
  for (const entry of createdFiles) {
    const actual = snapshotPerformanceSetupPath(root, entry.change.path);
    if (!samePerformanceSetupSnapshot(entry.promotion.after, actual)) {
      throw setupError('STALE_PATH', `Invocation-owned postimage changed: ${entry.change.path}`);
    }
  }
}

function verifyInvocationPostimages(
  root: string,
  expectedRoot: ExistingPerformancePathSnapshot,
  directories: readonly PerformanceSetupDirectory[],
  createdFiles: readonly CreatedFile[]
): void {
  assertDirectoryIdentity(root, expectedRoot, 'Project root');
  verifyCreatedDirectoryIdentities(root, directories);
  verifyCreatedFilePostimages(root, createdFiles);
}

function assertDirectoryIdentity(root: string, expected: ExistingPerformancePathSnapshot, label: string): void {
  const actual = snapshotPerformanceSetupPath(root, expected.path);
  if (
    !actual.exists ||
    actual.kind !== 'directory' ||
    actual.dev !== expected.dev ||
    actual.ino !== expected.ino
  ) {
    throw setupError('STALE_PATH', `${label} identity changed: ${expected.path}`);
  }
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

function fileChanges(plan: PerformanceSetupPlan): readonly Extract<PerformanceSetupChange, { readonly operation: 'createFile' }>[] {
  return plan.changes
    .filter((change): change is Extract<PerformanceSetupChange, { readonly operation: 'createFile' }> => change.operation === 'createFile')
    .sort((left, right) => compareStrings(left.path, right.path));
}

/**
 * Rollback deliberately preserves all paths. POSIX has no conditional unlink
 * or rmdir keyed by the inspected inode, so cleanup could delete a user's
 * replacement after a check. The recovery record is the safe handoff.
 */
function rollbackTransaction(
  createdFiles: readonly CreatedFile[],
  directories: readonly PerformanceSetupDirectory[]
): readonly string[] {
  return [
    ...[...createdFiles].reverse().map(
      (entry) => `Preserved ${entry.change.path}; pathname-based rollback deletion is unavailable without a final-leaf identity CAS.`
    ),
    ...[...directories].reverse().map(
      (directory) => `Preserved ${directory.path}; pathname-based rollback deletion is unavailable without a final-leaf identity CAS.`
    )
  ];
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
    'INCONSISTENT_SNAPSHOT',
    'UNSAFE_FINAL_LEAF_CAS_UNAVAILABLE'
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
