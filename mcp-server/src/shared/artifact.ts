import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fail, ok, type Failure, type Success } from './result.js';

function artifactWriteFailure(command: string, outputPath: string, message: string, exists = false): Failure {
  return fail(exists ? 'ARTIFACT_EXISTS' : 'COMMAND_FAILED', command, null, '', message, [
    `Choose a new artifact outputPath under a writable directory: ${outputPath}`,
    'This tool refuses to overwrite existing artifact files.'
  ]);
}

function isAlreadyExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST';
}

export function prepareArtifactFile(command: string, outputPath: string): Success<{ path: string }> | Failure {
  if (outputPath.trim().length === 0) {
    return artifactWriteFailure(command, outputPath, 'Artifact outputPath must not be empty.');
  }

  if (existsSync(outputPath)) {
    return artifactWriteFailure(command, outputPath, `Refusing to overwrite existing artifact: ${outputPath}`, true);
  }

  try {
    mkdirSync(dirname(outputPath), { recursive: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return artifactWriteFailure(command, outputPath, message);
  }

  if (existsSync(outputPath)) {
    return artifactWriteFailure(command, outputPath, `Refusing to overwrite existing artifact: ${outputPath}`, true);
  }

  return ok({ path: outputPath });
}

export function prepareArtifactDirectory(command: string, outputDir: string): Success<{ path: string }> | Failure {
  if (outputDir.trim().length === 0) {
    return artifactWriteFailure(command, outputDir, 'Artifact outputDir must not be empty.');
  }

  try {
    if (existsSync(outputDir)) {
      if (!statSync(outputDir).isDirectory() || readdirSync(outputDir).length > 0) {
        return artifactWriteFailure(command, outputDir, `Refusing to reuse existing artifact: ${outputDir}`, true);
      }
    } else {
      mkdirSync(outputDir, { recursive: true });
    }

    return ok({ path: outputDir });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return artifactWriteFailure(command, outputDir, message, isAlreadyExists(error));
  }
}

export function temporarySibling(path: string): string {
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${path}.tmp-${suffix}`;
}

export function promoteArtifact(
  command: string,
  temporaryPath: string,
  outputPath: string
): Success<{ path: string }> | Failure {
  try {
    copyFileSync(temporaryPath, outputPath, constants.COPYFILE_EXCL);
    return ok({ path: outputPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return artifactWriteFailure(command, outputPath, message, isAlreadyExists(error));
  } finally {
    removeArtifactBestEffort(temporaryPath);
  }
}

export function writeTextArtifact(
  command: string,
  outputPath: string,
  content: string
): Success<{ path: string }> | Failure {
  try {
    writeFileSync(outputPath, content, { encoding: 'utf8', flag: 'wx' });
    return ok({ path: outputPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return artifactWriteFailure(command, outputPath, message, isAlreadyExists(error));
  }
}

export function removeArtifactBestEffort(path: string): void {
  try {
    rmSync(path, { force: true, recursive: true });
  } catch {
    // Best effort cleanup only; the caller still reports the primary failure.
  }
}
