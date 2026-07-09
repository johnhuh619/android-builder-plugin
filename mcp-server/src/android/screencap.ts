import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fail, ok, type Failure } from '../shared/result.js';

export type BinarySpawnProcess = (
  file: string,
  args: string[],
  options: { shell: false; windowsHide: true }
) => ChildProcessWithoutNullStreams;

export interface BinarySuccess {
  ok: true;
  bytes: Buffer;
}

export type BinaryResult = BinarySuccess | Failure;

const MAX_SCREENSHOT_BYTES = 8_000_000;
const MAX_STDERR_BYTES = 256_000;

export function buildScreencapArgs(deviceId: string): string[] {
  return ['-s', deviceId, 'exec-out', 'screencap', '-p'];
}

function appendLimited(chunks: Buffer[], chunk: Buffer, maxBytes: number): void {
  chunks.push(chunk);
  let size = chunks.reduce((total, item) => total + item.byteLength, 0);
  while (size > maxBytes && chunks.length > 0) {
    const removed = chunks.shift();
    size -= removed?.byteLength ?? 0;
  }
}

function buildSizedBufferAppender(maxBytes: number): {
  append: (chunk: Buffer) => boolean;
  toBuffer: () => Buffer;
} {
  const chunks: Buffer[] = [];
  let size = 0;

  return {
    append(chunk: Buffer): boolean {
      if (size + chunk.byteLength > maxBytes) {
        return false;
      }

      chunks.push(chunk);
      size += chunk.byteLength;
      return true;
    },
    toBuffer(): Buffer {
      return Buffer.concat(chunks);
    }
  };
}

export async function captureScreencapPng(
  adbExecutable: string,
  deviceId: string,
  spawnProcess: BinarySpawnProcess = spawn
): Promise<BinaryResult> {
  const args = buildScreencapArgs(deviceId);
  const command = [adbExecutable, ...args].join(' ');

  return await new Promise<BinaryResult>((resolve) => {
    const stdout = buildSizedBufferAppender(MAX_SCREENSHOT_BYTES);
    const stderrChunks: Buffer[] = [];
    let settled = false;
    let overflowed = false;

    const settle = (result: BinaryResult): void => {
      if (settled) {
        return;
      }

      settled = true;
      resolve(result);
    };

    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnProcess(adbExecutable, args, { shell: false, windowsHide: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      settle(fail('COMMAND_FAILED', command, null, '', message));
      return;
    }

    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      const stderr = Buffer.concat(stderrChunks).toString('utf8');
      settle(fail('COMMAND_TIMEOUT', command, null, '', stderr || 'Timed out capturing Android screencap.'));
    }, 30_000);

    child.stdout.on('data', (chunk: Buffer) => {
      if (overflowed) {
        return;
      }

      if (!stdout.append(chunk)) {
        overflowed = true;
        child.kill('SIGTERM');
      }
    });
    child.stderr.on('data', (chunk: Buffer) => appendLimited(stderrChunks, chunk, MAX_STDERR_BYTES));
    child.once('error', (error) => {
      clearTimeout(timeout);
      settle(fail('COMMAND_FAILED', command, null, '', error.message));
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      setImmediate(() => {
        const bytes = stdout.toBuffer();
        const stderr = Buffer.concat(stderrChunks).toString('utf8');

        if (overflowed) {
          settle(
            fail(
              'COMMAND_FAILED',
              command,
              code,
              '',
              `Android screencap exceeded ${MAX_SCREENSHOT_BYTES} bytes; refusing to return a truncated PNG.`
            )
          );
          return;
        }

        if (code === 0 && bytes.length > 0) {
          settle(ok({ bytes }));
          return;
        }

        settle(fail('COMMAND_FAILED', command, code, '', stderr || 'adb screencap returned no PNG bytes.'));
      });
    });
  });
}
