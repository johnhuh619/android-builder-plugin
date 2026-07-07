import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prepareCommandInvocation, runCommand } from '../src/shared/command.js';

describe('runCommand', () => {
  it('captures stdout for successful commands', async () => {
    const result = await runCommand(process.execPath, ['-e', 'console.log("hello")']);

    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe('hello');
  });

  it('masks secrets in successful command strings', async () => {
    const result = await runCommand(process.execPath, [
      '-e',
      'process.exit(0)',
      'Authorization: Bearer success-secret',
      'password=success-secret',
      'token: success-secret'
    ]);

    expect(result.command).toContain('Authorization: Bearer [REDACTED]');
    expect(result.command).toContain('password=[REDACTED]');
    expect(result.command).toContain('token: [REDACTED]');
  });

  it('routes Windows command launchers through cmd.exe without shell mode', () => {
    const invocation = prepareCommandInvocation(
      'C:\\project\\gradlew.bat',
      ['assembleDebug', '-Ptoken: secret'],
      'win32'
    );

    expect(invocation.file).toBe('cmd.exe');
    expect(invocation.args).toEqual(['/d', '/s', '/c', '""C:\\project\\gradlew.bat" "assembleDebug" "-Ptoken: secret""']);
    expect(invocation.command).toBe('C:\\project\\gradlew.bat assembleDebug "-Ptoken: [REDACTED]"');
  });

  it('executes Windows batch launchers with spaces in the path', async () => {
    if (process.platform !== 'win32') {
      const invocation = prepareCommandInvocation('/tmp/hello world.bat', ['arg'], 'linux');

      expect(invocation.file).toBe('/tmp/hello world.bat');
      return;
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'android command runner '));
    const batchPath = join(tempDir, 'hello world.bat');

    try {
      await writeFile(batchPath, '@echo off\r\necho hello %~1 %~2\r\n', 'utf8');

      const result = await runCommand(batchPath, ['from', 'bat']);

      expect(result.ok).toBe(true);
      expect(result.stdout.trim()).toBe('hello from bat');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('passes Windows batch metacharacter arguments literally', async () => {
    if (process.platform !== 'win32') {
      const invocation = prepareCommandInvocation('C:\\project\\hello world.bat', ['a&echoINJECTED'], 'win32');

      expect(invocation.args[3]).toContain('"a^&echoINJECTED"');
      return;
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'android command runner '));
    const batchPath = join(tempDir, 'meta chars.bat');

    try {
      await writeFile(batchPath, '@echo off\r\necho arg=%~1\r\n', 'utf8');

      const result = await runCommand(batchPath, ['a&echoINJECTED']);

      expect(result.ok).toBe(true);
      expect(result.stdout.trim()).toBe('arg=a&echoINJECTED');
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('classifies timed out commands as COMMAND_TIMEOUT', async () => {
    const result = await runCommand(process.execPath, ['-e', 'setTimeout(() => {}, 2000)'], {
      timeoutMs: 100
    });

    expect(result.ok).toBe(false);
    expect(result.classification).toBe('COMMAND_TIMEOUT');
  });
});
