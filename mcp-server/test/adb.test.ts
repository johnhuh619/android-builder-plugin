import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAdbDevices, resolveAdbExecutable } from '../src/android/adb.js';

describe('adb helpers', () => {
  it('parses adb devices -l output with details and emulator metadata', () => {
    const output = [
      'List of devices attached',
      'emulator-5554\tdevice product:sdk model:Pixel_7 device:emu transport_id:1',
      'ABC123\toffline',
      ''
    ].join('\n');

    expect(parseAdbDevices(output)).toEqual([
      {
        id: 'emulator-5554',
        state: 'device',
        isEmulator: true,
        details: {
          product: 'sdk',
          model: 'Pixel_7',
          device: 'emu',
          transport_id: '1'
        }
      },
      {
        id: 'ABC123',
        state: 'offline',
        isEmulator: false,
        details: {}
      }
    ]);
  });

  it('resolves adb.exe under ANDROID_HOME platform-tools on Windows', () => {
    const sdkRoot = 'C:\\Android\\Sdk';

    expect(resolveAdbExecutable({ ANDROID_HOME: sdkRoot }, 'win32')).toBe(
      join(sdkRoot, 'platform-tools', 'adb.exe')
    );
  });
});
