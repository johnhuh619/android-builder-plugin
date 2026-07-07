import { spawn } from 'node:child_process';
import { fail, maskSecrets, type ErrorClassification, type Failure, ok } from './result.js';

export interface CommandOptions {
  cwd?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  classificationOnFailure?: ErrorClassification;
  env?: NodeJS.ProcessEnv;
}

export interface CommandSuccess {
  ok: true;
  command: string;
  exitCode: 0;
  stdout: string;
  stderr: string;
}

export type CommandResult = CommandSuccess | Failure;

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_OUTPUT_BYTES = 512_000;
const TIMEOUT_CLOSE_FALLBACK_MS = 1_000;

interface CommandInvocation {
  file: string;
  args: string[];
  command: string;
  windowsVerbatimArguments?: boolean;
}

function formatCommand(file: string, args: string[]): string {
  return [file, ...args]
    .map((part) => (/\s/.test(part) ? JSON.stringify(part) : part))
    .join(' ');
}

function quoteCmdArgument(part: string): string {
  const escaped = part.replace(/([%^&|<>()"!\n\r])/g, '^$1');
  return `"${escaped}"`;
}

function isWindowsCommandLauncher(file: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' && /\.(?:cmd|bat)$/i.test(file);
}

export function prepareCommandInvocation(
  file: string,
  args: string[],
  platform: NodeJS.Platform = process.platform
): CommandInvocation {
  const command = maskSecrets(formatCommand(file, args));

  if (!isWindowsCommandLauncher(file, platform)) {
    return { file, args, command };
  }

  const commandLine = `"${[quoteCmdArgument(file), ...args.map(quoteCmdArgument)].join(' ')}"`;

  return {
    file: 'cmd.exe',
    args: ['/d', '/s', '/c', commandLine],
    command,
    windowsVerbatimArguments: true
  };
}

function appendBounded(current: string, chunk: Buffer, maxOutputBytes: number): string {
  const next = current + chunk.toString('utf8');
  const bytes = Buffer.from(next, 'utf8');

  if (bytes.byteLength <= maxOutputBytes) {
    return next;
  }

  return bytes.subarray(bytes.byteLength - maxOutputBytes).toString('utf8');
}

export async function runCommand(
  file: string,
  args: string[] = [],
  options: CommandOptions = {}
): Promise<CommandResult> {
  const invocation = prepareCommandInvocation(file, args);
  const command = invocation.command;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  return await new Promise<CommandResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let timeout: NodeJS.Timeout | undefined;
    let timeoutCloseFallback: NodeJS.Timeout | undefined;

    const timeoutFailure = (): Failure =>
      fail('COMMAND_TIMEOUT', command, null, stdout, stderr, [
        `Increase timeoutMs above ${timeoutMs} if the command is expected to take longer.`,
        'Check whether the Android toolchain or device process is waiting for input.'
      ]);

    const settle = (result: CommandResult): void => {
      if (settled) {
        return;
      }

      settled = true;
      if (timeout) {
        clearTimeout(timeout);
      }
      if (timeoutCloseFallback) {
        clearTimeout(timeoutCloseFallback);
      }
      resolve(result);
    };

    const child = (() => {
      try {
        return spawn(invocation.file, invocation.args, {
          cwd: options.cwd,
          env: options.env ? { ...process.env, ...options.env } : process.env,
          shell: false,
          windowsHide: true,
          windowsVerbatimArguments: invocation.windowsVerbatimArguments
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        settle(
          fail(
            options.classificationOnFailure ?? 'COMMAND_FAILED',
            command,
            null,
            stdout,
            stderr ? `${stderr}\n${message}` : message
          )
        );
        return undefined;
      }
    })();

    if (!child) {
      return;
    }

    timeout = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      timeoutCloseFallback = setTimeout(() => {
        settle(timeoutFailure());
      }, TIMEOUT_CLOSE_FALLBACK_MS);
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = appendBounded(stdout, chunk, maxOutputBytes);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = appendBounded(stderr, chunk, maxOutputBytes);
    });

    child.on('error', (error) => {
      settle(
        fail(
          options.classificationOnFailure ?? 'COMMAND_FAILED',
          command,
          null,
          stdout,
          stderr ? `${stderr}\n${error.message}` : error.message
        )
      );
    });

    child.on('close', (code) => {
      if (timedOut) {
        settle(timeoutFailure());
        return;
      }

      if (code === 0) {
        settle(ok({ command, exitCode: 0, stdout, stderr }));
        return;
      }

      settle(
        fail(
          options.classificationOnFailure ?? 'COMMAND_FAILED',
          command,
          code,
          stdout,
          stderr
        )
      );
    });
  });
}
