import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getAdbCommandEnv, parseAdbDevices, resolveAdbExecutable } from '../src/android/adb.js';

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

  it('preserves no permissions state and reason details', () => {
    const output = [
      'List of devices attached',
      'ABC123\tno permissions (udev rules); see [http://developer.android.com/tools/device.html]',
      ''
    ].join('\n');

    expect(parseAdbDevices(output)).toEqual([
      {
        id: 'ABC123',
        state: 'no permissions',
        isEmulator: false,
        details: {
          reason: '(udev rules); see [http://developer.android.com/tools/device.html]'
        }
      }
    ]);
  });

  it('merges adb command env with process env before resolving executable', () => {
    const originalAndroidHome = process.env.ANDROID_HOME;
    const sdkRoot = 'C:\\Global\\Android\\Sdk';

    process.env.ANDROID_HOME = sdkRoot;

    try {
      expect(resolveAdbExecutable(getAdbCommandEnv({ PATH: 'custom-path' }), 'win32')).toBe(
        join(sdkRoot, 'platform-tools', 'adb.exe')
      );
    } finally {
      if (originalAndroidHome === undefined) {
        delete process.env.ANDROID_HOME;
      } else {
        process.env.ANDROID_HOME = originalAndroidHome;
      }
    }
  });
});
