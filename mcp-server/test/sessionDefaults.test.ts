import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AdbDevice } from '../src/android/adb.js';
import type { AvdInfo } from '../src/android/avd.js';
import { detectProject } from '../src/project/gradle.js';
import {
  createSessionDefaultsStore,
  resolveSessionDefaults,
  validateSessionDefaults,
  type SessionDefaults,
  type SessionValidationDependencies
} from '../src/session/defaults.js';
import { fail, ok } from '../src/shared/result.js';

const blankFieldCases = (
  ['cwd', 'module', 'variant', 'applicationId', 'deviceId', 'avdName', 'outputDir'] as const
).flatMap((field) => [
  { field, description: 'empty', value: '' },
  { field, description: 'whitespace-only', value: ' \t ' }
]);

function dependencies(options: { devices?: AdbDevice[]; avds?: AvdInfo[] } = {}): SessionValidationDependencies {
  return {
    detectProject: (cwd) => ({
      gradleRoot: cwd === '/repo/app' ? '/repo' : cwd,
      settingsFile: null,
      gradleExecutable: 'gradle',
      appModules: [{ name: 'app', path: '/repo/app', buildFile: '/repo/app/build.gradle.kts', applicationIds: ['com.example.app'] }]
    }),
    listDevices: async () => options.devices ?? [],
    listAvds: async () => ok({ avds: options.avds ?? [] })
  };
}

async function createAndroidFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'session-defaults-'));
  await mkdir(join(root, 'app', 'src', 'main'), { recursive: true });
  await writeFile(join(root, 'settings.gradle.kts'), 'include(":app")\n', 'utf8');
  await writeFile(
    join(root, 'app', 'build.gradle.kts'),
    'plugins { id("com.android.application") }\nandroid { defaultConfig { applicationId = "com.example.app" } }\n',
    'utf8'
  );
  return root;
}

describe('session defaults', () => {
  it('defaults the variant to debug without selecting a device or AVD', async () => {
    await expect(validateSessionDefaults({}, dependencies())).resolves.toEqual({ ok: true, defaults: { variant: 'debug' } });
  });

  it.each(blankFieldCases)(
    'rejects a supplied $description $field before running discovery',
    async ({ field, value }) => {
      const calls = { project: 0, devices: 0, avds: 0 };
      const baseDependencies = dependencies();
      const trackingDependencies: SessionValidationDependencies = {
        detectProject: (cwd) => {
          calls.project += 1;
          return baseDependencies.detectProject(cwd);
        },
        listDevices: async () => {
          calls.devices += 1;
          return [];
        },
        listAvds: async () => {
          calls.avds += 1;
          return ok({ avds: [] });
        }
      };

      const result = await validateSessionDefaults({ [field]: value } as Partial<SessionDefaults>, trackingDependencies);

      expect(result).toMatchObject({
        ok: false,
        classification: 'SESSION_INVALID',
        stderrTail: expect.stringContaining(`${field} must not be blank`)
      });
      expect(calls).toEqual({ project: 0, devices: 0, avds: 0 });
    }
  );

  it('preserves nonblank project and output paths containing internal spaces', async () => {
    const cwd = '/repo with spaces';
    const outputDir = 'artifacts/review shots';

    const result = await validateSessionDefaults({ cwd, outputDir }, dependencies());

    expect(result).toEqual({
      ok: true,
      defaults: { cwd, variant: 'debug', outputDir: join(cwd, outputDir) }
    });
  });

  it('resolves nested project cwd and relative output directories under its Gradle root', async () => {
    const root = await createAndroidFixture();

    try {
      await expect(
        validateSessionDefaults(
          { cwd: join(root, 'app', 'src', 'main'), module: 'app', outputDir: 'artifacts/screenshots' },
          { ...dependencies(), detectProject }
        )
      ).resolves.toEqual({
        ok: true,
        defaults: { cwd: root, module: 'app', variant: 'debug', outputDir: join(root, 'artifacts', 'screenshots') }
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it.each(['../outside', 'artifacts/../../outside'])(
    'rejects relative output directories that escape the Gradle root: %s',
    async (outputDir) => {
      const result = await validateSessionDefaults({ cwd: '/repo', outputDir }, dependencies());

      expect(result).toMatchObject({ ok: false, classification: 'SESSION_INVALID' });
    }
  );

  it('allows an explicitly absolute output directory', async () => {
    const result = await validateSessionDefaults({ cwd: '/repo', outputDir: '/outside' }, dependencies());

    expect(result).toEqual({
      ok: true,
      defaults: { cwd: '/repo', variant: 'debug', outputDir: '/outside' }
    });
  });

  it('fails validation for an unknown Android module', async () => {
    const result = await validateSessionDefaults({ cwd: '/repo', module: 'missing' }, dependencies());

    expect(result).toMatchObject({ ok: false, classification: 'SESSION_INVALID' });
  });

  it.each([
    { devices: [{ id: 'emulator-5554', state: 'offline', isEmulator: true, details: {} }] },
    {
      devices: [
        { id: 'emulator-5554', state: 'device', isEmulator: true, details: {} },
        { id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }
      ]
    }
  ])('fails validation for offline or ambiguous requested devices', async ({ devices }) => {
    const result = await validateSessionDefaults({ deviceId: 'emulator-5554' }, dependencies({ devices }));

    expect(result).toMatchObject({ ok: false, classification: 'SESSION_INVALID' });
  });

  it('fails validation for an unknown requested AVD', async () => {
    const result = await validateSessionDefaults({ avdName: 'Pixel_API_35' }, dependencies());

    expect(result).toMatchObject({ ok: false, classification: 'SESSION_INVALID' });
  });

  it('clears the prior defaults and resolves explicit fields without mutating storage', () => {
    const store = createSessionDefaultsStore();
    store.replace({ cwd: '/repo', module: 'app', variant: 'debug', deviceId: 'emulator-5554' });

    expect(resolveSessionDefaults(store.get(), { variant: 'release' })).toEqual({
      cwd: '/repo',
      module: 'app',
      variant: 'release',
      deviceId: 'emulator-5554'
    });
    expect(store.get()?.variant).toBe('debug');
    expect(store.clear()).toEqual({ cwd: '/repo', module: 'app', variant: 'debug', deviceId: 'emulator-5554' });
    expect(store.get()).toBeNull();
  });

  it('returns AVD discovery failures unchanged', async () => {
    const discoveryFailure = fail('COMMAND_FAILED', 'emulator -list-avds', 1, '', 'emulator unavailable');
    const result = await validateSessionDefaults(
      { avdName: 'Pixel_API_35' },
      { ...dependencies(), listAvds: async () => discoveryFailure }
    );

    expect(result).toEqual(discoveryFailure);
  });
});
