import { describe, expect, it } from 'vitest';
import { buildInstallLaunch, type BuildInstallLaunchDependencies } from '../src/project/buildInstallLaunch.js';
import type { DetectedProject } from '../src/project/gradle.js';
import { fail, ok } from '../src/shared/result.js';

const PROJECT: DetectedProject = {
  gradleRoot: '/work/App',
  settingsFile: '/work/App/settings.gradle.kts',
  gradleExecutable: '/work/App/gradlew',
  appModules: [
    { name: 'app', path: '/work/App/app', buildFile: '/work/App/app/build.gradle.kts', applicationIds: ['com.example.app'] }
  ]
};

function command(stdout = '') {
  return ok({ command: 'cmd', exitCode: 0 as const, stdout, stderr: '' });
}

function fixture(overrides: Partial<BuildInstallLaunchDependencies> = {}) {
  const calls: string[] = [];
  const dependencies: BuildInstallLaunchDependencies = {
    detectProject: () => PROJECT,
    runGradle: async (_project, args) => {
      calls.push(`gradle ${args.join(' ')}`);
      return command();
    },
    findApks: () => ['/work/App/app/build/outputs/apk/debug/app-debug.apk'],
    adb: async (args) => {
      calls.push(`adb ${args.join(' ')}`);
      return command();
    },
    ...overrides
  };
  return { dependencies, calls };
}

describe('buildInstallLaunch', () => {
  it('builds, installs, and launches the single app module in order', async () => {
    const test = fixture();

    const result = await buildInstallLaunch({ cwd: '/work/App', deviceId: 'emulator-5554' }, test.dependencies);

    expect(result).toMatchObject({
      ok: true,
      module: 'app',
      packageName: 'com.example.app',
      apkPath: '/work/App/app/build/outputs/apk/debug/app-debug.apk'
    });
    expect(test.calls).toEqual([
      'gradle :app:assembleDebug',
      'adb -s emulator-5554 install -r /work/App/app/build/outputs/apk/debug/app-debug.apk',
      'adb -s emulator-5554 shell monkey --pct-syskeys 0 -p com.example.app -c android.intent.category.LAUNCHER 1'
    ]);
  });

  it('launches an explicit activity with am start', async () => {
    const test = fixture();

    await buildInstallLaunch({ cwd: '/work/App', deviceId: 'd', activity: '.MainActivity' }, test.dependencies);

    expect(test.calls.at(-1)).toBe('adb -s d shell am start -W -n com.example.app/.MainActivity');
  });

  it('asks for a module before building when several app modules exist', async () => {
    const test = fixture({
      detectProject: () => ({
        ...PROJECT,
        appModules: [PROJECT.appModules[0]!, { ...PROJECT.appModules[0]!, name: 'wear', applicationIds: ['com.example.wear'] }]
      })
    });

    const result = await buildInstallLaunch({ cwd: '/work/App', deviceId: 'd' }, test.dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(test.calls).toEqual([]);
  });

  it('asks for a package name before building when the application ID is ambiguous', async () => {
    const test = fixture({
      detectProject: () => ({ ...PROJECT, appModules: [{ ...PROJECT.appModules[0]!, applicationIds: [] }] })
    });

    const result = await buildInstallLaunch({ cwd: '/work/App', deviceId: 'd' }, test.dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'APP_LAUNCH_FAILED' });
    expect(test.calls).toEqual([]);

    const explicit = await buildInstallLaunch({ cwd: '/work/App', deviceId: 'd', packageName: 'com.example.flavor' }, test.dependencies);
    expect(explicit).toMatchObject({ ok: true, packageName: 'com.example.flavor' });
  });

  it('stops at the first failing step', async () => {
    const test = fixture({
      runGradle: async () => fail('GRADLE_BUILD_FAILED', 'gradlew :app:assembleDebug', 1, '', 'boom')
    });

    const result = await buildInstallLaunch({ cwd: '/work/App', deviceId: 'd' }, test.dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'GRADLE_BUILD_FAILED' });
    expect(test.calls).toEqual([]);
  });

  it('refuses to guess between several debug APKs', async () => {
    const test = fixture({ findApks: () => ['/a/app-arm64-debug.apk', '/a/app-x86_64-debug.apk'] });

    const result = await buildInstallLaunch({ cwd: '/work/App', deviceId: 'd' }, test.dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'APK_NOT_FOUND' });
    expect(test.calls).toEqual(['gradle :app:assembleDebug']);
  });

  it('reports a missing project as GRADLE_NOT_FOUND', async () => {
    const test = fixture({
      detectProject: () => {
        throw new Error('No Gradle root');
      }
    });

    await expect(buildInstallLaunch({ cwd: '/missing', deviceId: 'd' }, test.dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'GRADLE_NOT_FOUND'
    });
  });
});
