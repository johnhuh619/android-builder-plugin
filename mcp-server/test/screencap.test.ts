import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { buildScreencapArgs, captureScreencapPng, type BinarySpawnProcess } from '../src/android/screencap.js';

function fakeSpawn(stdoutChunks: Buffer[], stderrChunks: Buffer[], closeCode: number): BinarySpawnProcess {
  return () => {
    const child = new EventEmitter() as ReturnType<BinarySpawnProcess>;
    child.stdout = Readable.from(stdoutChunks);
    child.stderr = Readable.from(stderrChunks);
    child.kill = () => true;
    queueMicrotask(() => child.emit('close', closeCode, null));
    return child;
  };
}

describe('buildScreencapArgs', () => {
  it('builds adb exec-out screencap args', () => {
    expect(buildScreencapArgs('emulator-5554')).toEqual(['-s', 'emulator-5554', 'exec-out', 'screencap', '-p']);
  });
});

describe('captureScreencapPng', () => {
  it('returns PNG bytes on success', async () => {
    const result = await captureScreencapPng('adb', 'emulator-5554', fakeSpawn([Buffer.from([0x89, 0x50])], [], 0));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect([...result.bytes]).toEqual([0x89, 0x50]);
    }
  });

  it('returns failure output when adb exits non-zero', async () => {
    const result = await captureScreencapPng('adb', 'emulator-5554', fakeSpawn([], [Buffer.from('device offline')], 1));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.classification).toBe('COMMAND_FAILED');
      expect(result.stderrTail).toContain('device offline');
    }
  });
});
