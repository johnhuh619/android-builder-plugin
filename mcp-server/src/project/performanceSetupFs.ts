import { createHash, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  snapshotPerformancePath,
  type ExistingPerformancePathSnapshot,
  type PerformancePathSnapshot
} from './performanceGradle.js';

const MAX_SETUP_FILE_BYTES = 4 * 1024 * 1024;

export interface PerformanceSetupStage {
  readonly path: string;
  readonly expected: PerformancePathSnapshot;
  readonly expectedRoot: ExistingPerformancePathSnapshot;
  readonly expectedParent: ExistingPerformancePathSnapshot;
  readonly temporaryPath: string;
  readonly temporaryName: string;
  readonly temporary: ExistingPerformancePathSnapshot;
  readonly postimageSha256: string;
}

export interface PerformanceSetupPromotion {
  readonly path: string;
  readonly before: PerformancePathSnapshot;
  readonly after: ExistingPerformancePathSnapshot;
}

export interface PerformanceSetupDirectory {
  readonly path: string;
  readonly snapshot: ExistingPerformancePathSnapshot;
}

export interface StagePerformanceSetupFileInput {
  readonly root: string;
  readonly path: string;
  readonly expected: PerformancePathSnapshot;
  readonly contents: string;
  readonly expectedRoot?: ExistingPerformancePathSnapshot;
  readonly expectedParent?: ExistingPerformancePathSnapshot;
  readonly mode?: number;
}

export interface PromotePerformanceSetupStageInput {
  readonly root: string;
  readonly stage: PerformanceSetupStage;
}

export interface DiscardPerformanceSetupStageInput {
  readonly root: string;
  readonly stage: PerformanceSetupStage;
}

export interface CreatePerformanceSetupDirectoryInput {
  readonly root: string;
  readonly path: string;
  readonly expectedRoot?: ExistingPerformancePathSnapshot;
  readonly expectedParent: ExistingPerformancePathSnapshot;
  readonly mode?: number;
}

export interface CreatePerformanceSetupFileInput {
  readonly root: string;
  readonly path: string;
  readonly expected: Extract<PerformancePathSnapshot, { readonly exists: false }>;
  readonly contents: string;
  readonly expectedRoot?: ExistingPerformancePathSnapshot;
  readonly expectedParent: ExistingPerformancePathSnapshot;
  readonly mode?: number;
}

export interface RemovePerformanceSetupOwnedFileInput {
  readonly root: string;
  readonly path: string;
  readonly expectedRoot?: ExistingPerformancePathSnapshot;
  readonly expected: ExistingPerformancePathSnapshot;
  readonly expectedParent: ExistingPerformancePathSnapshot;
}

export interface RemovePerformanceSetupOwnedDirectoryInput {
  readonly root: string;
  readonly path: string;
  readonly expectedRoot?: ExistingPerformancePathSnapshot;
  readonly expected: ExistingPerformancePathSnapshot;
  readonly expectedParent: ExistingPerformancePathSnapshot;
}

interface WireSnapshot {
  readonly exists: boolean;
  readonly kind?: 'file' | 'directory';
  readonly dev?: string;
  readonly ino?: string;
  readonly mode?: number;
  readonly size?: number;
  readonly sha256?: string | null;
}

interface MutationResponse {
  readonly ok: true;
  readonly snapshot?: WireSnapshot;
  readonly removed?: boolean;
}

interface MutationFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

type MutationResult = MutationResponse | MutationFailure;

/**
 * All mutations go through a short-lived child whose current working directory
 * is descended one component at a time after lstat/fstat identity agreement.
 * Node does not expose openat(2), so this is the same POSIX no-follow model the
 * strict reader uses. Windows deliberately fails closed rather than silently
 * following a replacement path.
 */
const SECURE_SETUP_MUTATOR_SOURCE = String.raw`
const fs = require('node:fs');
const crypto = require('node:crypto');

class MutationError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function fail(code, message) {
  throw new MutationError(code, message);
}

function codeOf(error) {
  return error && typeof error === 'object' && typeof error.code === 'string' ? error.code : null;
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function plainSnapshot(stats, kind, buffer) {
  if (stats.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('FILE_TOO_LARGE', 'Path size exceeds the JSON-safe range.');
  }
  return {
    exists: true,
    kind,
    dev: String(stats.dev),
    ino: String(stats.ino),
    mode: Number(stats.mode),
    size: Number(stats.size),
    sha256: kind === 'file' ? crypto.createHash('sha256').update(buffer).digest('hex') : null
  };
}

function assertSameSnapshot(expected, actual, label) {
  if (!expected || typeof expected.exists !== 'boolean') {
    fail('MALFORMED_EXPECTATION', 'Expected snapshot is malformed.');
  }
  if (expected.exists === false) {
    if (actual !== null) {
      fail('STALE_PATH', label + ' was created or changed after planning.');
    }
    return;
  }
  if (actual === null || actual.kind !== expected.kind || actual.dev !== expected.dev || actual.ino !== expected.ino || actual.mode !== expected.mode || actual.size !== expected.size || actual.sha256 !== expected.sha256) {
    fail('STALE_PATH', label + ' no longer matches its planned snapshot.');
  }
}

function assertDirectoryIdentity(expected, actual, label) {
  if (!expected || expected.exists !== true || expected.kind !== 'directory') {
    fail('MALFORMED_EXPECTATION', 'Expected parent directory snapshot is malformed.');
  }
  if (!actual.isDirectory() || String(actual.dev) !== expected.dev || String(actual.ino) !== expected.ino) {
    fail('STALE_PATH', label + ' directory identity changed.');
  }
}

function checkedCurrentDirectory(expected) {
  let descriptor;
  try {
    descriptor = fs.openSync('.', fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    const actual = fs.fstatSync(descriptor, { bigint: true });
    assertDirectoryIdentity(expected, actual, 'Current');
    return actual;
  } finally {
    if (descriptor !== undefined) {
      fs.closeSync(descriptor);
    }
  }
}

function enterParent(root, parts, expectedParent, expectedRoot) {
  let rootStats;
  try {
    rootStats = fs.lstatSync(root, { bigint: true });
  } catch (error) {
    fail('INVALID_PROJECT_ROOT', 'Unable to inspect project root: ' + messageOf(error));
  }
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    fail('SYMLINK_REJECTED', 'Refusing a non-directory or symlinked project root.');
  }
  try {
    process.chdir(root);
  } catch (error) {
    fail('INVALID_PROJECT_ROOT', 'Unable to enter project root: ' + messageOf(error));
  }
  checkedCurrentDirectory(expectedRoot);
  if (parts.length === 0) {
    checkedCurrentDirectory(expectedParent);
    return;
  }
  for (const part of parts) {
    let initial;
    try {
      initial = fs.lstatSync(part, { bigint: true });
    } catch (error) {
      fail('STALE_PATH', 'Missing planned parent directory: ' + part + ' (' + messageOf(error) + ')');
    }
    if (initial.isSymbolicLink() || !initial.isDirectory()) {
      fail('SYMLINK_REJECTED', 'Refusing a symlinked or non-directory parent path component: ' + part);
    }
    try {
      process.chdir(part);
    } catch (error) {
      fail('STALE_PATH', 'Unable to enter planned parent directory: ' + messageOf(error));
    }
    const descriptor = fs.openSync('.', fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try {
      const actual = fs.fstatSync(descriptor, { bigint: true });
      if (!actual.isDirectory() || !sameIdentity(initial, actual)) {
        fail('STALE_PATH', 'A parent directory changed while descending.');
      }
    } finally {
      fs.closeSync(descriptor);
    }
  }
  checkedCurrentDirectory(expectedParent);
}

function validateName(name, label) {
  if (typeof name !== 'string' || name.length === 0 || name === '.' || name === '..' || name.includes('/') || name.includes('\\\\')) {
    fail('MALFORMED_PATH', 'Invalid ' + label + ' name.');
  }
}

function inspectFinalFile(name) {
  let initial;
  try {
    initial = fs.lstatSync(name, { bigint: true });
  } catch (error) {
    if (codeOf(error) === 'ENOENT') {
      return null;
    }
    fail('PROJECT_READ_FAILED', 'Unable to inspect target: ' + messageOf(error));
  }
  if (initial.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', 'Refusing a symlinked setup target.');
  }
  if (!initial.isFile()) {
    fail('UNSAFE_PATH_KIND', 'Expected a regular setup file.');
  }
  let descriptor;
  try {
    descriptor = fs.openSync(name, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!opened.isFile() || !sameIdentity(initial, opened)) {
      fail('STALE_PATH', 'Setup target changed while opening.');
    }
    const buffer = fs.readFileSync(descriptor);
    const finalStats = fs.fstatSync(descriptor, { bigint: true });
    if (!sameIdentity(opened, finalStats) || finalStats.size !== opened.size) {
      fail('STALE_PATH', 'Setup target changed while reading.');
    }
    return plainSnapshot(finalStats, 'file', buffer);
  } finally {
    if (descriptor !== undefined) {
      fs.closeSync(descriptor);
    }
  }
}

function inspectFinalDirectory(name) {
  let stats;
  try {
    stats = fs.lstatSync(name, { bigint: true });
  } catch (error) {
    if (codeOf(error) === 'ENOENT') {
      return null;
    }
    fail('PROJECT_READ_FAILED', 'Unable to inspect directory: ' + messageOf(error));
  }
  if (stats.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', 'Refusing a symlinked setup directory.');
  }
  if (!stats.isDirectory()) {
    fail('UNSAFE_PATH_KIND', 'Expected a setup directory.');
  }
  const descriptor = fs.openSync(name, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    if (!opened.isDirectory() || !sameIdentity(stats, opened)) {
      fail('STALE_PATH', 'Setup directory changed while opening.');
    }
    return plainSnapshot(opened, 'directory', null);
  } finally {
    fs.closeSync(descriptor);
  }
}

function stage(payload) {
  validateName(payload.name, 'target');
  validateName(payload.temporaryName, 'temporary');
  const actual = inspectFinalFile(payload.name);
  assertSameSnapshot(payload.expected, actual, 'Target');
  const contents = Buffer.from(payload.contentsBase64, 'base64');
  if (contents.length > payload.maxBytes) {
    fail('FILE_TOO_LARGE', 'Refusing an oversized generated setup file.');
  }
  let descriptor;
  try {
    descriptor = fs.openSync(payload.temporaryName, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, payload.mode);
    fs.writeFileSync(descriptor, contents);
    fs.fsyncSync(descriptor);
    const stats = fs.fstatSync(descriptor, { bigint: true });
    if (!stats.isFile()) {
      fail('UNSAFE_PATH_KIND', 'Staged setup file is not regular.');
    }
    return plainSnapshot(stats, 'file', contents);
  } finally {
    if (descriptor !== undefined) {
      fs.closeSync(descriptor);
    }
  }
}

function assertTemporary(payload) {
  const actual = inspectFinalFile(payload.temporaryName);
  assertSameSnapshot(payload.temporary, actual, 'Staged temporary file');
  return actual;
}

function promote(payload) {
  validateName(payload.name, 'target');
  validateName(payload.temporaryName, 'temporary');
  fail('UNSAFE_FINAL_LEAF_CAS_UNAVAILABLE', 'Refusing final-file promotion because Node/POSIX cannot conditionally replace the inspected leaf identity.');
}

function discard(payload) {
  validateName(payload.temporaryName, 'temporary');
  fail('UNSAFE_FINAL_LEAF_CAS_UNAVAILABLE', 'Refusing pathname-based staged-file deletion because Node/POSIX cannot conditionally unlink the inspected leaf identity.');
}

function createFile(payload) {
  validateName(payload.name, 'target');
  const current = inspectFinalFile(payload.name);
  assertSameSnapshot(payload.expected, current, 'Target');
  const contents = Buffer.from(payload.contentsBase64, 'base64');
  if (contents.length > payload.maxBytes) {
    fail('FILE_TOO_LARGE', 'Refusing an oversized generated setup file.');
  }
  let descriptor;
  try {
    try {
      descriptor = fs.openSync(
        payload.name,
        fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW,
        payload.mode
      );
    } catch (error) {
      if (codeOf(error) === 'EEXIST') {
        fail('COLLISION', 'A planned setup file appeared before exclusive creation.');
      }
      fail('FILE_CREATE_FAILED', 'Unable to exclusively create setup file: ' + messageOf(error));
    }
    fs.writeFileSync(descriptor, contents);
    fs.fsyncSync(descriptor);
    const created = fs.fstatSync(descriptor, { bigint: true });
    if (!created.isFile()) {
      fail('UNSAFE_PATH_KIND', 'Created setup file is not regular.');
    }
    const linked = inspectFinalFile(payload.name);
    if (linked === null || linked.dev !== String(created.dev) || linked.ino !== String(created.ino) || linked.sha256 !== crypto.createHash('sha256').update(contents).digest('hex')) {
      fail('STALE_PATH', 'Exclusive setup file creation lost its final path before postimage capture.');
    }
    return linked;
  } finally {
    if (descriptor !== undefined) {
      fs.closeSync(descriptor);
    }
  }
}

function makeDirectory(payload) {
  validateName(payload.name, 'directory');
  const existing = inspectFinalDirectory(payload.name);
  if (existing !== null) {
    fail('COLLISION', 'A planned setup directory already exists.');
  }
  try {
    fs.mkdirSync(payload.name, { mode: payload.mode });
  } catch (error) {
    if (codeOf(error) === 'EEXIST') {
      fail('COLLISION', 'A planned setup directory appeared before exclusive creation.');
    }
    fail('DIRECTORY_CREATE_FAILED', 'Unable to create setup directory: ' + messageOf(error));
  }
  const created = inspectFinalDirectory(payload.name);
  if (created === null) {
    fail('STALE_PATH', 'Created setup directory disappeared before identity capture.');
  }
  return created;
}

function removeFile(payload) {
  validateName(payload.name, 'target');
  fail('UNSAFE_FINAL_LEAF_CAS_UNAVAILABLE', 'Refusing pathname-based file deletion because Node/POSIX cannot conditionally unlink the inspected leaf identity.');
}

function removeDirectory(payload) {
  validateName(payload.name, 'directory');
  fail('UNSAFE_FINAL_LEAF_CAS_UNAVAILABLE', 'Refusing pathname-based directory deletion because Node/POSIX cannot conditionally remove the inspected leaf identity.');
}

function run() {
  const root = process.argv[1];
  const parts = JSON.parse(process.argv[2]);
  const payload = JSON.parse(process.argv[3]);
  if (typeof root !== 'string' || !Array.isArray(parts) || parts.some((part) => typeof part !== 'string' || part.length === 0 || part === '.' || part === '..' || part.includes('/') || part.includes('\\\\'))) {
    fail('MALFORMED_PATH', 'Invalid secure setup path components.');
  }
  if (!payload || typeof payload !== 'object' || typeof payload.action !== 'string' || !payload.expectedRoot || !payload.expectedParent) {
    fail('MALFORMED_REQUEST', 'Invalid secure setup mutation request.');
  }
  if (typeof fs.constants.O_NOFOLLOW !== 'number' || typeof fs.constants.O_DIRECTORY !== 'number') {
    fail('SECURE_TRAVERSAL_UNAVAILABLE', 'No-follow directory traversal is unavailable.');
  }
  enterParent(root, parts, payload.expectedParent, payload.expectedRoot);
  switch (payload.action) {
    case 'stage': return { ok: true, snapshot: stage(payload) };
    case 'promote': return { ok: true, snapshot: promote(payload) };
    case 'discard': return { ok: true, removed: discard(payload) };
    case 'createFile': return { ok: true, snapshot: createFile(payload) };
    case 'mkdir': return { ok: true, snapshot: makeDirectory(payload) };
    case 'removeFile': return { ok: true, removed: removeFile(payload) };
    case 'removeDirectory': return { ok: true, removed: removeDirectory(payload) };
    default: fail('MALFORMED_REQUEST', 'Unsupported secure setup mutation action.');
  }
}

try {
  process.stdout.write(JSON.stringify(run()));
} catch (error) {
  const code = error instanceof MutationError ? error.code : 'SETUP_MUTATION_FAILED';
  process.stdout.write(JSON.stringify({ ok: false, code, message: messageOf(error) }));
}
`;

export function snapshotPerformanceSetupPath(root: string, path: string): PerformancePathSnapshot {
  return snapshotPerformancePath(resolve(root), assertContained(resolve(root), path));
}

export function samePerformanceSetupSnapshot(
  left: PerformancePathSnapshot,
  right: PerformancePathSnapshot
): boolean {
  if (left.exists !== right.exists || left.path !== right.path) {
    return false;
  }
  if (!left.exists || !right.exists) {
    return true;
  }
  return (
    left.kind === right.kind &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.size === right.size &&
    left.sha256 === right.sha256
  );
}

export function createPerformanceSetupDirectory(input: CreatePerformanceSetupDirectoryInput): PerformanceSetupDirectory {
  const root = resolve(input.root);
  const path = assertContained(root, input.path);
  const expectedRoot = expectedRootSnapshot(root, input.expectedRoot);
  const response = invokeMutation(root, dirname(path), {
    action: 'mkdir',
    name: leafName(path),
    expectedRoot: wireExistingDirectory(expectedRoot),
    expectedParent: wireExistingDirectory(input.expectedParent),
    mode: input.mode ?? 0o755
  });
  const snapshot = parseExistingSnapshot(path, response.snapshot, 'directory');
  return Object.freeze({ path, snapshot });
}

/**
 * Creates a previously-missing regular file through O_EXCL. Unlike rename
 * replacement, O_EXCL has an atomic no-clobber contract: a competing final
 * leaf causes a conflict and is never overwritten.
 */
export function createPerformanceSetupFile(input: CreatePerformanceSetupFileInput): PerformanceSetupPromotion {
  const root = resolve(input.root);
  const path = assertContained(root, input.path);
  const expected = normalizeSnapshot(path, input.expected);
  if (expected.exists) {
    throw new Error(`Exclusive performance setup creation requires a missing-path snapshot: ${path}`);
  }
  const expectedRoot = expectedRootSnapshot(root, input.expectedRoot);
  const expectedParent = requireExistingDirectory(
    normalizeSnapshot(dirname(path), input.expectedParent),
    'Expected parent directory'
  );
  const contents = Buffer.from(input.contents, 'utf8');
  if (contents.byteLength > MAX_SETUP_FILE_BYTES) {
    throw new Error(`Refusing a generated setup file larger than ${MAX_SETUP_FILE_BYTES} bytes.`);
  }
  const response = invokeMutation(root, dirname(path), {
    action: 'createFile',
    name: leafName(path),
    expected: wireSnapshot(expected),
    expectedRoot: wireExistingDirectory(expectedRoot),
    expectedParent: wireExistingDirectory(expectedParent),
    contentsBase64: contents.toString('base64'),
    maxBytes: MAX_SETUP_FILE_BYTES,
    mode: input.mode ?? 0o644
  });
  const after = parseExistingSnapshot(path, response.snapshot, 'file');
  const expectedHash = createHash('sha256').update(contents).digest('hex');
  if (after.sha256 !== expectedHash) {
    throw new Error(`Exclusive setup file postimage hash mismatch: ${path}`);
  }
  return Object.freeze({ path, before: expected, after });
}

export function stagePerformanceSetupFile(input: StagePerformanceSetupFileInput): PerformanceSetupStage {
  const root = resolve(input.root);
  const path = assertContained(root, input.path);
  const expected = normalizeSnapshot(path, input.expected);
  const expectedRoot = expectedRootSnapshot(root, input.expectedRoot);
  const expectedParent = input.expectedParent === undefined
    ? requireExistingDirectory(snapshotPerformanceSetupPath(root, dirname(path)), 'Expected parent directory')
    : requireExistingDirectory(normalizeSnapshot(dirname(path), input.expectedParent), 'Expected parent directory');
  const contents = Buffer.from(input.contents, 'utf8');
  if (contents.byteLength > MAX_SETUP_FILE_BYTES) {
    throw new Error(`Refusing a generated setup file larger than ${MAX_SETUP_FILE_BYTES} bytes.`);
  }
  const temporaryName = `.androidbuildmcp-performance-${randomBytes(20).toString('hex')}.tmp`;
  const response = invokeMutation(root, dirname(path), {
    action: 'stage',
    name: leafName(path),
    temporaryName,
    expected: wireSnapshot(expected),
    expectedRoot: wireExistingDirectory(expectedRoot),
    expectedParent: wireExistingDirectory(expectedParent),
    contentsBase64: contents.toString('base64'),
    maxBytes: MAX_SETUP_FILE_BYTES,
    mode: input.mode ?? modeForReplacement(expected)
  });
  const temporaryPath = join(dirname(path), temporaryName);
  const temporary = parseExistingSnapshot(temporaryPath, response.snapshot, 'file');
  return Object.freeze({
    path,
    expected,
    expectedRoot,
    expectedParent,
    temporaryPath,
    temporaryName,
    temporary,
    postimageSha256: createHash('sha256').update(contents).digest('hex')
  });
}

export function promotePerformanceSetupStage(input: PromotePerformanceSetupStageInput): PerformanceSetupPromotion {
  const root = resolve(input.root);
  const stage = input.stage;
  const path = assertContained(root, stage.path);
  const response = invokeMutation(root, dirname(path), {
    action: 'promote',
    name: leafName(path),
    temporaryName: stage.temporaryName,
    expected: wireSnapshot(stage.expected),
    expectedRoot: wireExistingDirectory(stage.expectedRoot),
    expectedParent: wireExistingDirectory(stage.expectedParent),
    temporary: wireSnapshot(stage.temporary)
  });
  const after = parseExistingSnapshot(path, response.snapshot, 'file');
  if (after.sha256 !== stage.postimageSha256) {
    throw new Error(`Promoted setup file postimage hash mismatch: ${path}`);
  }
  return Object.freeze({ path, before: stage.expected, after });
}

export function discardPerformanceSetupStage(input: DiscardPerformanceSetupStageInput): boolean {
  const root = resolve(input.root);
  const stage = input.stage;
  const path = assertContained(root, stage.path);
  const response = invokeMutation(root, dirname(path), {
    action: 'discard',
    temporaryName: stage.temporaryName,
    expectedRoot: wireExistingDirectory(stage.expectedRoot),
    expectedParent: wireExistingDirectory(stage.expectedParent),
    temporary: wireSnapshot(stage.temporary)
  });
  return response.removed === true;
}

export function removePerformanceSetupOwnedFile(input: RemovePerformanceSetupOwnedFileInput): boolean {
  const root = resolve(input.root);
  const path = assertContained(root, input.path);
  const expectedRoot = expectedRootSnapshot(root, input.expectedRoot);
  const response = invokeMutation(root, dirname(path), {
    action: 'removeFile',
    name: leafName(path),
    expected: wireSnapshot(normalizeSnapshot(path, input.expected)),
    expectedRoot: wireExistingDirectory(expectedRoot),
    expectedParent: wireExistingDirectory(input.expectedParent)
  });
  return response.removed === true;
}

export function removePerformanceSetupOwnedDirectory(input: RemovePerformanceSetupOwnedDirectoryInput): boolean {
  const root = resolve(input.root);
  const path = assertContained(root, input.path);
  const expectedRoot = expectedRootSnapshot(root, input.expectedRoot);
  const response = invokeMutation(root, dirname(path), {
    action: 'removeDirectory',
    name: leafName(path),
    expected: wireSnapshot(normalizeSnapshot(path, input.expected)),
    expectedRoot: wireExistingDirectory(expectedRoot),
    expectedParent: wireExistingDirectory(input.expectedParent)
  });
  return response.removed === true;
}

function invokeMutation(root: string, parent: string, payload: Record<string, unknown>): MutationResponse {
  if (process.platform === 'win32') {
    throw new Error('Secure descriptor-anchored performance setup mutation is unavailable on Windows.');
  }
  const resolvedRoot = resolve(root);
  const resolvedParent = assertContained(resolvedRoot, parent);
  const relativeParent = relative(resolvedRoot, resolvedParent);
  const parts = relativeParent.length === 0 ? [] : relativeParent.split(sep).filter(Boolean);
  const child = spawnSync(
    process.execPath,
    ['--input-type=commonjs', '--eval', SECURE_SETUP_MUTATOR_SOURCE, resolvedRoot, JSON.stringify(parts), JSON.stringify(payload)],
    { encoding: 'utf8', maxBuffer: Math.ceil(MAX_SETUP_FILE_BYTES * 4 / 3) + 128 * 1024 }
  );
  if (child.error !== undefined || child.status !== 0) {
    throw new Error(`Unable to start secure setup mutation: ${child.error?.message ?? child.stderr}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(child.stdout) as unknown;
  } catch {
    throw new Error('Secure setup mutation returned an invalid response.');
  }
  if (!isRecord(parsed) || (parsed.ok !== true && parsed.ok !== false)) {
    throw new Error('Secure setup mutation returned a malformed response.');
  }
  if (parsed.ok === false) {
    const code = typeof parsed.code === 'string' ? parsed.code : 'SETUP_MUTATION_FAILED';
    const message = typeof parsed.message === 'string' ? parsed.message : 'Secure setup mutation failed.';
    throw Object.assign(new Error(`${code}: ${message}`), { code });
  }
  return {
    ok: true,
    ...(isRecord(parsed.snapshot) ? { snapshot: parsed.snapshot as unknown as WireSnapshot } : {}),
    ...(typeof parsed.removed === 'boolean' ? { removed: parsed.removed } : {})
  };
}

function assertContained(root: string, candidate: string): string {
  const path = resolve(candidate);
  const relativePath = relative(root, path);
  if (path !== root && (relativePath === '..' || relativePath.startsWith(`..${sep}`) || isAbsolute(relativePath))) {
    throw new Error(`Performance setup path escapes the project root: ${candidate}`);
  }
  return path;
}

function leafName(path: string): string {
  const parent = dirname(path);
  const name = relative(parent, path);
  if (name.length === 0 || name === '.' || name === '..' || name.includes(sep)) {
    throw new Error(`Performance setup path has no safe leaf name: ${path}`);
  }
  return name;
}

function normalizeSnapshot(path: string, snapshot: PerformancePathSnapshot): PerformancePathSnapshot {
  if (snapshot.path !== path) {
    throw new Error(`Performance setup snapshot path mismatch: expected ${path}, received ${snapshot.path}`);
  }
  return snapshot;
}

function requireExistingDirectory(snapshot: PerformancePathSnapshot, label: string): ExistingPerformancePathSnapshot {
  if (!snapshot.exists || snapshot.kind !== 'directory') {
    throw new Error(`${label} must be an existing non-symlink directory.`);
  }
  return snapshot;
}

function expectedRootSnapshot(root: string, supplied: ExistingPerformancePathSnapshot | undefined): ExistingPerformancePathSnapshot {
  if (supplied === undefined) {
    return requireExistingDirectory(snapshotPerformanceSetupPath(root, root), 'Expected project root directory');
  }
  return requireExistingDirectory(normalizeSnapshot(root, supplied), 'Expected project root directory');
}

function modeForReplacement(expected: PerformancePathSnapshot): number {
  return expected.exists && expected.kind === 'file' ? expected.mode & 0o777 : 0o644;
}

function wireSnapshot(snapshot: PerformancePathSnapshot): WireSnapshot {
  if (!snapshot.exists) {
    return { exists: false };
  }
  return {
    exists: true,
    kind: snapshot.kind,
    dev: snapshot.dev,
    ino: snapshot.ino,
    mode: snapshot.mode,
    size: snapshot.size,
    sha256: snapshot.sha256
  };
}

function wireExistingDirectory(snapshot: ExistingPerformancePathSnapshot): WireSnapshot {
  if (snapshot.kind !== 'directory') {
    throw new Error(`Expected a directory snapshot: ${snapshot.path}`);
  }
  return wireSnapshot(snapshot);
}

function parseExistingSnapshot(
  path: string,
  value: WireSnapshot | undefined,
  expectedKind: 'file' | 'directory'
): ExistingPerformancePathSnapshot {
  if (
    value === undefined ||
    value.exists !== true ||
    value.kind !== expectedKind ||
    typeof value.dev !== 'string' || !/^[0-9]+$/.test(value.dev) ||
    typeof value.ino !== 'string' || !/^[0-9]+$/.test(value.ino) ||
    typeof value.mode !== 'number' || !Number.isSafeInteger(value.mode) ||
    typeof value.size !== 'number' || !Number.isSafeInteger(value.size) || value.size < 0 ||
    !(value.sha256 === null || typeof value.sha256 === 'string' && /^[a-f0-9]{64}$/.test(value.sha256))
  ) {
    throw new Error(`Secure setup mutation returned an invalid ${expectedKind} snapshot.`);
  }
  return Object.freeze({
    path,
    exists: true,
    kind: expectedKind,
    dev: value.dev,
    ino: value.ino,
    mode: value.mode,
    size: value.size,
    sha256: value.sha256
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
