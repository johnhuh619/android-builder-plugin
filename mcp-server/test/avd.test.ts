import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listAvds, type AvdDiscoveryDependencies } from '../src/android/avd.js';
import { fail, ok } from '../src/shared/result.js';

function createFixture(options: {
  paths?: string[];
  texts?: Record<string, string>;
  avdNames?: string;
} = {}): { dependencies: AvdDiscoveryDependencies; calls: Array<{ file: string; args: string[] }> } {
  const paths = new Set(options.paths ?? []);
  const texts = new Map(Object.entries(options.texts ?? {}));
  const calls: Array<{ file: string; args: string[] }> = [];
  const sdkRoot = '/Android/sdk';

  return {
    dependencies: {
      env: { ANDROID_HOME: sdkRoot },
      homeDir: '/Users/tester',
      pathExists: (path) => paths.has(path),
      readText: (path) => texts.get(path) ?? '',
      run: async (file, args) => {
        calls.push({ file, args });
        if (file === join(sdkRoot, 'emulator', 'emulator') && args.length === 1 && args[0] === '-list-avds') {
          return ok({ command: `${file} -list-avds`, exitCode: 0 as const, stdout: options.avdNames ?? '', stderr: '' });
        }
        return fail('COMMAND_FAILED', `${file} ${args.join(' ')}`, null, '', 'unexpected command');
      }
    },
    calls
  };
}

describe('AVD discovery', () => {
  it('sorts emulator AVD names and reads each definition metadata', async () => {
    const homeDir = '/Users/tester';
    const pixelPath = join(homeDir, '.android', 'avd', 'Pixel_8_API_35.avd');
    const tabletPath = join(homeDir, '.android', 'avd', 'Tablet_API_34.avd');
    const fixture = createFixture({
      avdNames: 'Tablet_API_34\nPixel_8_API_35\n',
      paths: [
        '/Android/sdk',
        join('/Android/sdk', 'emulator', 'emulator'),
        join(homeDir, '.android', 'avd', 'Pixel_8_API_35.ini'),
        join(homeDir, '.android', 'avd', 'Tablet_API_34.ini'),
        join(pixelPath, 'config.ini'),
        join(tabletPath, 'config.ini')
      ],
      texts: {
        [join(homeDir, '.android', 'avd', 'Pixel_8_API_35.ini')]: [
          `path=${pixelPath}`,
          'path.rel=avd/Pixel_8_API_35.avd',
          'target=android-35'
        ].join('\n'),
        [join(pixelPath, 'config.ini')]: [
          'abi.type=x86_64',
          'hw.device.name=Pixel 8',
          'target=android-35',
          'image.sysdir.1=system-images/android-35/google_apis/x86_64/'
        ].join('\n'),
        [join(homeDir, '.android', 'avd', 'Tablet_API_34.ini')]: 'path.rel=avd/Tablet_API_34.avd\ntarget=android-34',
        [join(tabletPath, 'config.ini')]: [
          'abi.type=arm64-v8a',
          'hw.device.name=Pixel Tablet',
          'image.sysdir.1=system-images/android-34/google_apis/arm64-v8a/'
        ].join('\n')
      }
    });

    await expect(listAvds(fixture.dependencies)).resolves.toEqual({
      ok: true,
      avds: [
        {
          name: 'Pixel_8_API_35',
          path: pixelPath,
          target: 'android-35',
          apiLevel: 35,
          abi: 'x86_64',
          device: 'Pixel 8'
        },
        {
          name: 'Tablet_API_34',
          path: tabletPath,
          target: 'android-34',
          apiLevel: 34,
          abi: 'arm64-v8a',
          device: 'Pixel Tablet'
        }
      ]
    });
    expect(fixture.calls).toEqual([{ file: join('/Android/sdk', 'emulator', 'emulator'), args: ['-list-avds'] }]);
  });

  it('preserves decimal Android API levels from AVD metadata', async () => {
    const homeDir = '/Users/tester';
    const avdPath = join(homeDir, '.android', 'avd', 'Phase2_API_36.avd');
    const fixture = createFixture({
      avdNames: 'Phase2_API_36\n',
      paths: [
        '/Android/sdk',
        join('/Android/sdk', 'emulator', 'emulator'),
        join(homeDir, '.android', 'avd', 'Phase2_API_36.ini'),
        join(avdPath, 'config.ini')
      ],
      texts: {
        [join(homeDir, '.android', 'avd', 'Phase2_API_36.ini')]: `path=${avdPath}\ntarget=android-36.1`,
        [join(avdPath, 'config.ini')]: [
          'abi.type=arm64-v8a',
          'hw.device.name=Pixel 9',
          'image.sysdir.1=system-images/android-36.1/google_apis/arm64-v8a/'
        ].join('\n')
      }
    });

    const result = await listAvds(fixture.dependencies);

    expect(result).toMatchObject({
      ok: true,
      avds: [{ name: 'Phase2_API_36', target: 'android-36.1', apiLevel: 36.1 }]
    });
  });
});
