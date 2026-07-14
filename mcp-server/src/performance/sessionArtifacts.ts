import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep, join } from 'node:path';
import { fail, maskSecrets, ok, tail, type Failure, type Success } from '../shared/result.js';
import type { CommandResult } from '../shared/command.js';

export interface PerformanceCommandEvidence {
  readonly name: string;
  readonly ok: boolean;
  readonly command: string;
  readonly exitCode: number | null;
  readonly stdoutTail: string;
  readonly stderrTail: string;
  readonly classification?: string;
}

export interface PerformanceSessionArtifacts {
  readonly path: string;
  readonly sessionId: string;
  recordCommand(name: string, result: CommandResult): void;
  copyEvidence(name: string, sourcePath: string): Success<{ path: string }> | Failure;
  writeSummary(summary: unknown): Success<{ path: string }> | Failure;
  writeManifest(context: unknown): Success<{ path: string }> | Failure;
}

export interface CreatePerformanceSessionArtifactsInput {
  readonly cwd: string;
  readonly outputDir: string;
  readonly sessionId: string;
}

export type CreatePerformanceSessionArtifactsResult = Success<{ artifacts: PerformanceSessionArtifacts }> | Failure;

export function createPerformanceSessionArtifacts(
  input: CreatePerformanceSessionArtifactsInput
): CreatePerformanceSessionArtifactsResult {
  const projectRoot = resolve(input.cwd);
  if (!isAbsolute(input.outputDir) || input.outputDir.trim() !== input.outputDir) {
    return artifactFailure('output directory must be an absolute path outside the project root.');
  }
  if (!isSafeName(input.sessionId)) {
    return artifactFailure('sessionId must contain only letters, digits, dots, underscores, or hyphens.');
  }
  const outputDir = resolve(input.outputDir);
  if (isInsideOrSame(realpathSync(projectRoot), realResolvedCandidate(outputDir))) {
    return artifactFailure('outputDir must be outside the project root so raw performance evidence never enters source control.');
  }
  if (existsSync(outputDir)) {
    return fail('ARTIFACT_EXISTS', 'create performance session artifacts', null, '', `Refusing to reuse existing output directory: ${outputDir}`);
  }
  try {
    mkdirSync(outputDir);
    if (!lstatSync(outputDir).isDirectory()) {
      return artifactFailure(`created output path is not a directory: ${outputDir}`);
    }
  } catch (error: unknown) {
    return artifactFailure(error instanceof Error ? error.message : String(error));
  }

  const commandEvidence = new Map<string, PerformanceCommandEvidence>();
  let summaryWritten = false;
  let manifestWritten = false;

  const writeExclusiveJson = (fileName: string, value: unknown): Success<{ path: string }> | Failure => {
    const path = join(outputDir, fileName);
    try {
      writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
      return ok({ path });
    } catch (error: unknown) {
      return fail(
        existsSync(path) ? 'ARTIFACT_EXISTS' : 'COMMAND_FAILED',
        `write ${fileName}`,
        null,
        '',
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  return ok({
    artifacts: Object.freeze({
      path: outputDir,
      sessionId: input.sessionId,
      recordCommand(name: string, result: CommandResult): void {
        if (!isSafeName(name)) {
          throw new Error('Performance command evidence name must be a safe file-like identifier.');
        }
        commandEvidence.set(name, commandEvidenceFrom(name, result));
      },
      copyEvidence(name: string, sourcePath: string): Success<{ path: string }> | Failure {
        if (!isSafeName(name) || !isAbsolute(sourcePath)) {
          return fail('COMMAND_FAILED', 'copy performance evidence', null, '', 'Evidence names must be safe and source paths must be absolute.');
        }
        const source = resolve(sourcePath);
        try {
          const sourceStat = lstatSync(source);
          if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) {
            return fail('COMMAND_FAILED', 'copy performance evidence', null, '', 'Refusing non-regular or symlinked evidence source.');
          }
          const destination = join(outputDir, name);
          copyFileSync(source, destination, constants.COPYFILE_EXCL);
          return ok({ path: destination });
        } catch (error: unknown) {
          return fail('COMMAND_FAILED', 'copy performance evidence', null, '', error instanceof Error ? error.message : String(error));
        }
      },
      writeSummary(summary: unknown): Success<{ path: string }> | Failure {
        if (summaryWritten) {
          return fail('ARTIFACT_EXISTS', 'write performance summary', null, '', 'performance-summary.json was already written for this session.');
        }
        const written = writeExclusiveJson('performance-summary.json', sanitizeValue(summary));
        if (written.ok) {
          summaryWritten = true;
        }
        return written;
      },
      writeManifest(context: unknown): Success<{ path: string }> | Failure {
        if (manifestWritten) {
          return fail('ARTIFACT_EXISTS', 'write performance manifest', null, '', 'performance-manifest.json was already written for this session.');
        }
        const written = writeExclusiveJson('performance-manifest.json', {
          sessionId: input.sessionId,
          context: sanitizeValue(context),
          commands: [...commandEvidence.values()].sort((left, right) => compareStrings(left.name, right.name))
        });
        if (written.ok) {
          manifestWritten = true;
        }
        return written;
      }
    })
  });
}

function commandEvidenceFrom(name: string, result: CommandResult): PerformanceCommandEvidence {
  if (result.ok) {
    return Object.freeze({
      name,
      ok: true,
      command: maskSecrets(result.command),
      exitCode: result.exitCode,
      stdoutTail: tail(maskSecrets(result.stdout)),
      stderrTail: tail(maskSecrets(result.stderr))
    });
  }
  return Object.freeze({
    name,
    ok: false,
    command: maskSecrets(result.command),
    exitCode: result.exitCode,
    stdoutTail: tail(maskSecrets(result.stdoutTail)),
    stderrTail: tail(maskSecrets(result.stderrTail)),
    classification: result.classification
  });
}

function artifactFailure(message: string): Failure {
  return fail('COMMAND_FAILED', 'create performance session artifacts', null, '', message, [
    'Choose a new absolute empty output directory outside the Android project root.'
  ]);
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return maskSecrets(value);
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, sanitizeValue(entry)]));
  }
  return value;
}

function isSafeName(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}

function isInsideOrSame(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}

function realResolvedCandidate(path: string): string {
  let current = path;
  while (!existsSync(current)) {
    const parent = resolve(current, '..');
    if (parent === current) break;
    current = parent;
  }
  return resolve(realpathSync(current), relative(current, path));
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
