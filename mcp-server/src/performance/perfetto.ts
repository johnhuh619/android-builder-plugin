import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { adb } from '../android/adb.js';
import type { CommandOptions, CommandResult } from '../shared/command.js';
import { maskSecrets, type Failure } from '../shared/result.js';

const MIN_DURATION_MS = 1_000;
const MAX_DURATION_MS = 120_000;
const MAX_CATEGORIES = 32;

export type PerfettoCommandRunner = (args: string[], options?: CommandOptions) => Promise<CommandResult>;

export interface CapturePerfettoTraceInput {
  readonly cwd: string;
  readonly deviceId: string;
  readonly packageName: string;
  readonly outputDir: string;
  readonly durationMs: number;
  readonly categories?: readonly string[];
  readonly sessionId: string;
}

export type CapturePerfettoTraceResult =
  | {
      readonly status: 'captured';
      readonly tracePath: string;
      readonly deviceId: string;
      readonly packageName: string;
      readonly durationMs: number;
      readonly categories: readonly string[];
      readonly bytes: number;
    }
  | { readonly status: 'blocked'; readonly reason: string; readonly nextActions: readonly string[] }
  | { readonly status: 'failed'; readonly reason: string; readonly failure: Failure; readonly tracePath?: string };

export interface PerfettoDependencies {
  readonly runner?: PerfettoCommandRunner;
  readonly now?: () => number;
}

export async function capturePerfettoTrace(
  input: CapturePerfettoTraceInput,
  dependencies: PerfettoDependencies = {}
): Promise<CapturePerfettoTraceResult> {
  const blocked = validateInput(input);
  if (blocked !== null) {
    return blocked;
  }
  const outputDir = resolve(input.outputDir);
  try {
    mkdirSync(outputDir, { recursive: true });
    if (!statSync(outputDir).isDirectory()) {
      return blockedResult(`Perfetto outputDir is not a directory: ${outputDir}`);
    }
  } catch (error: unknown) {
    return blockedResult(error instanceof Error ? error.message : String(error));
  }

  const runner = dependencies.runner ?? ((args, options) => adb(args, options));
  const categories = [...(input.categories ?? [])];
  const timestamp = dependencies.now?.() ?? Date.now();
  const safeSessionId = input.sessionId;
  const remotePath = `/data/local/tmp/androidbuildmcp-perfetto-${safeSessionId}-${timestamp}.pftrace`;
  const tracePath = join(outputDir, `perfetto-${safeSessionId}-${timestamp}.pftrace`);
  if (existsSync(tracePath)) {
    return blockedResult(`Refusing to overwrite existing Perfetto trace: ${tracePath}`);
  }

  const capture = await runner([
    '-s', input.deviceId, 'shell', 'perfetto', '-o', remotePath, '-t', `${input.durationMs}ms`, ...categories
  ], { timeoutMs: input.durationMs + 30_000, maxOutputBytes: 128 * 1024, classificationOnFailure: 'PERFETTO_CAPTURE_FAILED' });
  if (!capture.ok) {
    return failedResult('Perfetto capture command failed.', capture);
  }

  try {
    const pull = await runner(['-s', input.deviceId, 'pull', remotePath, tracePath], {
      timeoutMs: 60_000,
      maxOutputBytes: 128 * 1024,
      classificationOnFailure: 'PERFETTO_CAPTURE_FAILED'
    });
    if (!pull.ok) {
      return failedResult('Perfetto trace pull failed.', pull);
    }
    let bytes: number;
    try {
      bytes = statSync(tracePath).size;
    } catch (error: unknown) {
      return failedResult('Perfetto trace was not present after adb pull.', commandFailure('inspect Perfetto trace', error));
    }
    if (bytes <= 0) {
      return failedResult('Perfetto trace is empty and cannot support a performance claim.', commandFailure('inspect Perfetto trace', 'empty trace'));
    }
    return Object.freeze({
      status: 'captured' as const,
      tracePath,
      deviceId: input.deviceId,
      packageName: input.packageName,
      durationMs: input.durationMs,
      categories: Object.freeze(categories),
      bytes
    });
  } finally {
    await runner(['-s', input.deviceId, 'shell', 'rm', '-f', remotePath], {
      timeoutMs: 15_000,
      maxOutputBytes: 32 * 1024,
      classificationOnFailure: 'PERFETTO_CAPTURE_FAILED'
    });
  }
}

function validateInput(input: CapturePerfettoTraceInput): CapturePerfettoTraceResult | null {
  if (!isAbsolute(input.cwd) || !isAbsolute(input.outputDir)) {
    return blockedResult('cwd and outputDir must be absolute paths.');
  }
  const projectRoot = realpathSync(resolve(input.cwd));
  const outputDir = resolve(input.outputDir);
  if (isInsideOrSame(projectRoot, realResolvedCandidate(outputDir))) {
    return blockedResult('Perfetto outputDir must be outside the project root.');
  }
  if (!isNonBlank(input.deviceId) || !isNonBlank(input.packageName) || !isSafeSessionId(input.sessionId)) {
    return blockedResult('deviceId, packageName, and sessionId must be explicit nonblank safe values.');
  }
  if (!Number.isInteger(input.durationMs) || input.durationMs < MIN_DURATION_MS || input.durationMs > MAX_DURATION_MS) {
    return blockedResult(`Perfetto durationMs must be an integer from ${MIN_DURATION_MS} to ${MAX_DURATION_MS}.`);
  }
  const categories = input.categories ?? [];
  if (categories.length > MAX_CATEGORIES || new Set(categories).size !== categories.length || categories.some((category) => !/^[A-Za-z0-9._-]{1,128}$/.test(category))) {
    return blockedResult('Perfetto categories must be unique simple category identifiers.');
  }
  return null;
}

function blockedResult(reason: string): CapturePerfettoTraceResult {
  return Object.freeze({
    status: 'blocked' as const,
    reason,
    nextActions: Object.freeze(['Choose an explicit physical device and an external output directory, then request a new bounded trace.'])
  });
}

function failedResult(reason: string, failure: Failure, tracePath?: string): CapturePerfettoTraceResult {
  return Object.freeze({ status: 'failed' as const, reason, failure, ...(tracePath === undefined ? {} : { tracePath }) });
}

function commandFailure(command: string, error: unknown): Failure {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    classification: 'PERFETTO_CAPTURE_FAILED',
    command: maskSecrets(command),
    exitCode: null,
    stdoutTail: '',
    stderrTail: maskSecrets(message),
    nextActions: ['Inspect the retained external trace artifact and device connection before retrying.']
  };
}

function isInsideOrSame(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}

function realResolvedCandidate(path: string): string {
  let current = resolve(path);
  while (!existsSync(current)) {
    const parent = resolve(current, '..');
    if (parent === current) break;
    current = parent;
  }
  return resolve(realpathSync(current), relative(current, path));
}

function isNonBlank(value: string): boolean {
  return value.trim().length > 0 && value === value.trim();
}

function isSafeSessionId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}
