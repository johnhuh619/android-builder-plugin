import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getAdbCommandEnv, gradleSdkEnv, parseAdbDevices, resolveAdbExecutable } from '../src/android/adb.js';
import {
  buildLaunchAppArgs,
  buildPackageActionArgs
} from '../src/tools/handlers.js';

describe('gradle SDK environment', () => {
  const macSdk = '/Users/tester/Library/Android/sdk';

  it('points Gradle at the default SDK when neither SDK variable is set', () => {
    expect(gradleSdkEnv({ HOME: '/Users/tester' }, 'darwin', (path) => path === macSdk)).toEqual({
      ANDROID_HOME: macSdk
    });
  });

  it('leaves an explicit SDK variable to Gradle', () => {
    const exists = () => true;
    expect(gradleSdkEnv({ HOME: '/Users/tester', ANDROID_HOME: '/opt/sdk' }, 'darwin', exists)).toBeUndefined();
    expect(gradleSdkEnv({ HOME: '/Users/tester', ANDROID_SDK_ROOT: '/opt/sdk' }, 'darwin', exists)).toBeUndefined();
  });

  it('adds nothing when no default SDK exists', () => {
    expect(gradleSdkEnv({ HOME: '/Users/tester' }, 'darwin', () => false)).toBeUndefined();
  });
});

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

  describe('resolveAdbExecutable without ANDROID_HOME/ANDROID_SDK_ROOT', () => {
    const tempDirs: string[] = [];
    const makeHome = () => {
      const dir = mkdtempSync(join(tmpdir(), 'adb-home-'));
      tempDirs.push(dir);
      return dir;
    };

    afterEach(() => {
      while (tempDirs.length > 0) {
        rmSync(tempDirs.pop()!, { recursive: true, force: true });
      }
    });

    it('falls back to the default macOS SDK location when the env vars are absent', () => {
      const home = makeHome();
      const adbPath = join(home, 'Library', 'Android', 'sdk', 'platform-tools', 'adb');
      mkdirSync(join(home, 'Library', 'Android', 'sdk', 'platform-tools'), { recursive: true });
      writeFileSync(adbPath, '');

      expect(resolveAdbExecutable({ HOME: home }, 'darwin')).toBe(adbPath);
    });

    it('falls back to the default Linux SDK location when the env vars are absent', () => {
      const home = makeHome();
      const adbPath = join(home, 'Android', 'Sdk', 'platform-tools', 'adb');
      mkdirSync(join(home, 'Android', 'Sdk', 'platform-tools'), { recursive: true });
      writeFileSync(adbPath, '');

      expect(resolveAdbExecutable({ HOME: home }, 'linux')).toBe(adbPath);
    });

    it('resolves adb.exe under LOCALAPPDATA on Windows when the env vars are absent', () => {
      const home = makeHome();
      const localAppData = join(home, 'AppData', 'Local');
      const adbPath = join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe');
      mkdirSync(join(localAppData, 'Android', 'Sdk', 'platform-tools'), { recursive: true });
      writeFileSync(adbPath, '');

      expect(resolveAdbExecutable({ USERPROFILE: home, LOCALAPPDATA: localAppData }, 'win32')).toBe(adbPath);
    });

    it('returns the bare executable name when no SDK is found (relies on PATH)', () => {
      const home = makeHome();
      expect(resolveAdbExecutable({ HOME: home }, 'darwin')).toBe('adb');
      expect(resolveAdbExecutable({ HOME: home }, 'win32')).toBe('adb.exe');
    });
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

describe('ADB command argument builders', () => {
  it('builds explicit package action args', () => {
    expect(buildPackageActionArgs('emulator-5554', 'clear', 'com.example.demo')).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'pm',
      'clear',
      'com.example.demo'
    ]);
    expect(buildPackageActionArgs('emulator-5554', 'uninstall', 'com.example.demo')).toEqual([
      '-s',
      'emulator-5554',
      'uninstall',
      'com.example.demo'
    ]);
  });

  it('launches a package without dispatching physical system-key events', () => {
    expect(buildLaunchAppArgs('emulator-5554', 'com.example.demo')).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'monkey',
      '--pct-syskeys',
      '0',
      '-p',
      'com.example.demo',
      '-c',
      'android.intent.category.LAUNCHER',
      '1'
    ]);
  });

  it('waits for an explicitly selected activity without resolving it', () => {
    expect(buildLaunchAppArgs('emulator-5554', 'com.example.demo', '.MainActivity')).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'am',
      'start',
      '-W',
      '-n',
      'com.example.demo/.MainActivity'
    ]);
    expect(buildLaunchAppArgs('emulator-5554', 'com.example.demo', 'com.example.demo/.MainActivity')).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'am',
      'start',
      '-W',
      '-n',
      'com.example.demo/.MainActivity'
    ]);
  });
});
