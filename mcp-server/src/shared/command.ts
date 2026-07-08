import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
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

type SpawnProcess = (file: string, args: string[], options: SpawnOptions) => ChildProcess;

interface CommandInvocation {
  file: string;
  args: string[];
  command: string;
  windowsVerbatimArguments?: boolean;
  validationError?: string;
}

function formatCommand(file: string, args: string[]): string {
  return [file, ...args]
    .map((part) => (/\s/.test(part) ? JSON.stringify(part) : part))
    .join(' ');
}

function isSplitSecretFlag(value: string): boolean {
  return /^--[\w-]*token$/i.test(value) || /^--password$/i.test(value);
}

function maskSecretArgs(args: string[]): string[] {
  return args.map((arg, index) => (index > 0 && isSplitSecretFlag(args[index - 1]) ? '[REDACTED]' : arg));
}

function quoteCmdArgument(part: string): string {
  const escaped = part.replace(/([%^&|<>()"!\n\r])/g, '^$1');
  return `"${escaped}"`;
}

function isWindowsCommandLauncher(file: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' && /\.(?:cmd|bat)$/i.test(file);
}

function hasLiteralDoubleQuote(value: string): boolean {
  return value.includes('"');
}

export function prepareCommandInvocation(
  file: string,
  args: string[],
  platform: NodeJS.Platform = process.platform
): CommandInvocation {
  const command = maskSecrets(formatCommand(file, maskSecretArgs(args)));

  if (!isWindowsCommandLauncher(file, platform)) {
    return { file, args, command };
  }

  if (args.some(hasLiteralDoubleQuote)) {
    return {
      file,
      args,
      command,
      validationError: 'Windows batch arguments cannot contain literal double quotes.'
    };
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
  if (maxOutputBytes <= 0) {
    return '';
  }

  const bytes = Buffer.concat([Buffer.from(current, 'utf8'), chunk]);
  let bounded = bytes.byteLength <= maxOutputBytes ? bytes : bytes.subarray(bytes.byteLength - maxOutputBytes);
  let output = bounded.toString('utf8');

  while (Buffer.byteLength(output, 'utf8') > maxOutputBytes && bounded.byteLength > 0) {
    bounded = bounded.subarray(1);
    output = bounded.toString('utf8');
  }

  return Buffer.byteLength(output, 'utf8') <= maxOutputBytes ? output : '';
}

function isProcessClosed(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForProcessClose(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (isProcessClosed(child)) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timeout = setTimeout(resolve, timeoutMs);
    child.once('close', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

export function terminateProcess(child: ChildProcess, spawnProcess: SpawnProcess = spawn): Promise<void> {
  if (process.platform === 'win32' && child.pid) {
    let killer: ChildProcess;

    try {
      // Targets the foreground process tree created by launchers such as gradlew.bat.
      // Intentionally detached background processes are outside this runner's boundary.
      killer = spawnProcess('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
        shell: false,
        stdio: 'ignore',
        windowsHide: true
      });
    } catch {
      child.kill('SIGTERM');
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      let settled = false;
      const timeout = setTimeout(() => {
        killer.kill('SIGTERM');
        finish(true);
      }, TIMEOUT_CLOSE_FALLBACK_MS);

      const finish = (useDirectChildKill = false): void => {
        if (settled) {
          return;
        }

        settled = true;
        clearTimeout(timeout);
        if (useDirectChildKill) {
          child.kill('SIGTERM');
          void waitForProcessClose(child, TIMEOUT_CLOSE_FALLBACK_MS).finally(resolve);
          return;
        }

        resolve();
      };

      killer.once('error', () => {
        finish(true);
      });
      killer.once('close', (code) => {
        finish(code !== 0);
      });
    });
  }

  child.kill('SIGTERM');
  return Promise.resolve();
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

  if (invocation.validationError) {
    return fail('COMMAND_FAILED', command, null, '', invocation.validationError);
  }

  return await new Promise<CommandResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;
    let cleanupComplete = false;
    let closedAfterTimeout = false;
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
          detached: process.platform === 'win32',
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
      void terminateProcess(child).finally(() => {
        cleanupComplete = true;
        if (closedAfterTimeout) {
          settle(timeoutFailure());
          return;
        }

        timeoutCloseFallback = setTimeout(() => {
          settle(timeoutFailure());
        }, TIMEOUT_CLOSE_FALLBACK_MS);
      });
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
        closedAfterTimeout = true;
        if (cleanupComplete) {
          settle(timeoutFailure());
        }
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
