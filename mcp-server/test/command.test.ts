import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/shared/command.js';

describe('runCommand', () => {
  it('captures stdout for successful commands', async () => {
    const result = await runCommand(process.execPath, ['-e', 'console.log("hello")']);

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe('hello');
  });

  it('classifies timed out commands as COMMAND_TIMEOUT', async () => {
    const result = await runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 2000)'], {
      timeoutMs: 100
    });

    expect(result.ok).toBe(false);
    expect(result.classification).toBe('COMMAND_TIMEOUT');
  });
});
