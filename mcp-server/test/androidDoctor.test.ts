import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { runAndroidDoctor, type AndroidDoctorDependencies } from '../src/environment/androidDoctor.js';
import { fail, ok } from '../src/shared/result.js';

const ANDROID_SDK_LICENSE = '8933bad161af4178b1185d1a37fbf41ea5269c55';
const ANDROID_SDK_PREVIEW_LICENSE = 'd56f5187479451eabf01fb78af6dfcb131a6481e';

interface FixtureOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  paths?: string[];
  directories?: Record<string, string[]>;
  texts?: Record<string, string>;
  javaVersion?: string | null;
  gradleVersion?: string | null;
}

function createFixture(options: FixtureOptions = {}): {
  dependencies: AndroidDoctorDependencies;
  calls: Array<{ file: string; args: string[]; env: NodeJS.ProcessEnv | undefined }>;
} {
  const paths = new Set(options.paths ?? []);
  const directories = new Map(Object.entries(options.directories ?? {}));
  const texts = new Map(Object.entries(options.texts ?? {}));
  const calls: Array<{ file: string; args: string[]; env: NodeJS.ProcessEnv | undefined }> = [];

  const run = async (file: string, args: string[] = [], commandOptions: { env?: NodeJS.ProcessEnv } = {}) => {
    calls.push({ file, args, env: commandOptions.env });

    if (file === 'java') {
      return options.javaVersion === null
        ? fail('COMMAND_FAILED', 'java -version', null, '', 'java: command not found')
        : ok({
            command: 'java -version',
            exitCode: 0 as const,
            stdout: '',
            stderr: `openjdk ${options.javaVersion ?? '21.0.5'} 2024-10-15\n`
          });
    }

    if (file === 'gradle') {
      return options.gradleVersion === null
        ? fail('COMMAND_FAILED', 'gradle --version', null, '', 'gradle: command not found')
        : ok({
            command: 'gradle --version',
            exitCode: 0 as const,
            stdout: `------------------------------------------------------------\nGradle ${options.gradleVersion ?? '9.1.0'}\n`,
            stderr: ''
          });
    }

    return fail('COMMAND_FAILED', `${file} ${args.join(' ')}`, null, '', 'unexpected command');
  };

  return {
    dependencies: {
      env: options.env ?? {},
      homeDir: options.homeDir ?? '/Users/tester',
      pathExists: (path) => paths.has(path),
      readDirectory: (path) => directories.get(path) ?? [],
      readText: (path) => texts.get(path) ?? '',
      run: run as AndroidDoctorDependencies['run']
    },
    calls
  };
}

function completeSdkFixture(root: string): FixtureOptions {
  return {
    paths: [
      root,
      join(root, 'platform-tools', 'adb'),
      join(root, 'emulator', 'emulator'),
      join(root, 'cmdline-tools', 'latest', 'bin', 'sdkmanager'),
      join(root, 'cmdline-tools', 'latest', 'bin', 'avdmanager'),
      join(root, 'platforms', 'android-36.1'),
      join(root, 'platforms', 'android-36.1', 'package.xml'),
      join(root, 'build-tools', '36.0.0'),
      join(root, 'licenses', 'android-sdk-license'),
      join(root, 'licenses', 'android-sdk-preview-license')
    ],
    texts: {
      [join(root, 'platforms', 'android-36.1', 'package.xml')]: [
        '<localPackage path="platforms;android-36.1">',
        '  <type-details><platform-details><api-level>36.1</api-level></platform-details></type-details>',
        '  <display-name>Android SDK Platform 36.1</display-name>',
        '</localPackage>'
      ].join('\n'),
      [join(root, 'licenses', 'android-sdk-license')]: ANDROID_SDK_LICENSE,
      [join(root, 'licenses', 'android-sdk-preview-license')]: ANDROID_SDK_PREVIEW_LICENSE
    }
  };
}

function check(report: { checks: Array<{ id: string }> }, id: string) {
  const value = report.checks.find((candidate) => candidate.id === id);
  expect(value, `expected ${id} check`).toBeDefined();
  return value!;
}

describe('Android environment doctor', () => {
  it('uses inherited PATH/asdf executables before SDK and Homebrew locations', async () => {
    const sdkRoot = '/env/android-sdk';
    const fixture = createFixture({
      ...completeSdkFixture(sdkRoot),
      env: {
        PATH: '/Users/tester/.asdf/shims:/usr/bin',
        JAVA_HOME: '/jdk-21',
        ANDROID_HOME: sdkRoot,
        ANDROID_SDK_ROOT: '/other/android-sdk'
      }
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: true, sdkRoot } });
    if (!result.ok) {
      return;
    }

    expect(fixture.calls).toEqual([
      { file: 'java', args: ['-version'], env: fixture.dependencies.env },
      { file: 'gradle', args: ['--version'], env: fixture.dependencies.env }
    ]);
    expect(check(result.report, 'java')).toMatchObject({ status: 'pass', version: '21.0.5' });
    expect(check(result.report, 'gradle')).toMatchObject({ status: 'pass', version: '9.1.0' });
    expect(check(result.report, 'sdkRoot')).toMatchObject({ status: 'pass', path: sdkRoot });
  });

  it('uses ANDROID_HOME ahead of standard SDK roots', async () => {
    const androidHome = '/env/android-sdk';
    const fallback = '/Users/tester/Library/Android/sdk';
    const fixture = createFixture({
      ...completeSdkFixture(androidHome),
      homeDir: '/Users/tester',
      env: { ANDROID_HOME: androidHome },
      paths: [...(completeSdkFixture(androidHome).paths ?? []), fallback]
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { sdkRoot: androidHome } });
  });

  it('falls back to the macOS SDK location when no explicit root is set', async () => {
    const sdkRoot = '/Users/tester/Library/Android/sdk';
    const fixture = createFixture({ ...completeSdkFixture(sdkRoot), homeDir: '/Users/tester' });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: true, sdkRoot } });
  });

  it('does not treat an Android Studio app bundle as an SDK', async () => {
    const fixture = createFixture({ paths: ['/Applications/Android Studio.app'] });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: false, sdkRoot: null } });
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'androidStudio')).toMatchObject({ status: 'pass', path: '/Applications/Android Studio.app' });
    expect(check(result.report, 'sdkRoot')).toMatchObject({ status: 'fail' });
  });

  it('treats a missing global Gradle 9.1.0 as unhealthy', async () => {
    const sdkRoot = '/env/android-sdk';
    const fixture = createFixture({ ...completeSdkFixture(sdkRoot), env: { ANDROID_HOME: sdkRoot }, gradleVersion: null });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: false } });
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'gradle')).toMatchObject({ status: 'fail', nextAction: expect.any(String) });
  });

  it('reports a missing Android Studio installation as a warning only', async () => {
    const sdkRoot = '/env/android-sdk';
    const fixture = createFixture({ ...completeSdkFixture(sdkRoot), env: { ANDROID_HOME: sdkRoot } });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: true } });
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'androidStudio')).toMatchObject({ status: 'warn' });
  });

  it('reads installed package metadata and accepted license hashes', async () => {
    const sdkRoot = '/env/android-sdk';
    const fixture = createFixture({ ...completeSdkFixture(sdkRoot), env: { ANDROID_HOME: sdkRoot } });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: true } });
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'platform')).toMatchObject({
      status: 'pass',
      path: join(sdkRoot, 'platforms', 'android-36.1'),
      version: '36.1'
    });
    expect(check(result.report, 'buildTools')).toMatchObject({
      status: 'pass',
      path: join(sdkRoot, 'build-tools', '36.0.0'),
      version: '36.0.0'
    });
    expect(check(result.report, 'licenses')).toMatchObject({ status: 'pass' });
  });
});
