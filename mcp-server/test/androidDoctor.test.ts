import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { runAndroidDoctor, type AndroidDoctorDependencies } from '../src/environment/androidDoctor.js';
import { fail, ok } from '../src/shared/result.js';

const ANDROID_SDK_LICENSE_ID = 'android-sdk-license';
const ANDROID_SDK_LICENSE_BODY = 'Fixture Android SDK License & Terms\n\nAccepted for deterministic tests.';
const ANDROID_SDK_LICENSE_XML_BODY = 'Fixture Android SDK License &amp; Terms\n\nAccepted for deterministic tests.';
const ANDROID_SDK_LICENSE = createHash('sha1').update(ANDROID_SDK_LICENSE_BODY, 'utf8').digest('hex');
const ANDROID_SDK_PREVIEW_LICENSE = '84831b9409646a918e30573bab4c9c91346d8abd';
const DIFFERENT_VALID_LICENSE_TOKEN = createHash('sha1').update('Different valid-looking license', 'utf8').digest('hex');

interface FixtureOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  paths?: string[];
  directories?: Record<string, string[]>;
  texts?: Record<string, string>;
  javaVersion?: string | null;
  javacVersion?: string | null;
  gradleVersion?: string | null;
  gradlePath?: string;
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

    if (file === 'javac') {
      return options.javacVersion === null
        ? fail('COMMAND_FAILED', 'javac -version', null, '', 'javac: command not found')
        : ok({
            command: 'javac -version',
            exitCode: 0 as const,
            stdout: `javac ${options.javacVersion ?? options.javaVersion ?? '21.0.5'}\n`,
            stderr: ''
          });
    }

    if (file === 'gradle' || file === options.gradlePath) {
      return options.gradleVersion === null || (options.gradlePath !== undefined && file !== options.gradlePath)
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

function packageXml(
  packagePath: string,
  packageBody: string[],
  usesLicenseRef = ANDROID_SDK_LICENSE_ID
): string {
  return [
    '<repository>',
    `  <license id="${ANDROID_SDK_LICENSE_ID}" type="text">${ANDROID_SDK_LICENSE_XML_BODY}</license>`,
    `  <localPackage path="${packagePath}">`,
    ...packageBody.map((line) => `    ${line}`),
    `    <uses-license ref="${usesLicenseRef}"/>`,
    '  </localPackage>',
    '</repository>'
  ].join('\n');
}

function platformPackageXml(usesLicenseRef = ANDROID_SDK_LICENSE_ID): string {
  return packageXml(
    'platforms;android-36.1',
    [
      '<type-details><api-level>36.1</api-level><extension-level>20</extension-level></type-details>',
      '<display-name>Android SDK Platform 36.1</display-name>'
    ],
    usesLicenseRef
  );
}

function buildToolsPackageXml(usesLicenseRef = ANDROID_SDK_LICENSE_ID): string {
  return packageXml(
    'build-tools;36.0.0',
    [
      '<type-details/>',
      '<revision><major>36</major><minor>0</minor><micro>0</micro></revision>',
      '<display-name>Android SDK Build-Tools 36</display-name>'
    ],
    usesLicenseRef
  );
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
      join(root, 'build-tools', '36.0.0', 'package.xml'),
      join(root, 'licenses', 'android-sdk-license'),
      join(root, 'licenses', 'android-sdk-preview-license')
    ],
    texts: {
      [join(root, 'platforms', 'android-36.1', 'package.xml')]: platformPackageXml(),
      [join(root, 'build-tools', '36.0.0', 'package.xml')]: buildToolsPackageXml(),
      [join(root, 'licenses', 'android-sdk-license')]: ANDROID_SDK_LICENSE,
      [join(root, 'licenses', 'android-sdk-preview-license')]: ANDROID_SDK_PREVIEW_LICENSE
    }
  };
}

function withoutSdkToolExecutables(root: string): FixtureOptions {
  const sdk = completeSdkFixture(root);
  const toolPaths = new Set([
    join(root, 'platform-tools', 'adb'),
    join(root, 'emulator', 'emulator'),
    join(root, 'cmdline-tools', 'latest', 'bin', 'sdkmanager'),
    join(root, 'cmdline-tools', 'latest', 'bin', 'avdmanager')
  ]);

  return {
    ...sdk,
    paths: sdk.paths?.filter((path) => !toolPaths.has(path))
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
      { file: 'javac', args: ['-version'], env: fixture.dependencies.env },
      { file: 'gradle', args: ['--version'], env: fixture.dependencies.env }
    ]);
    expect(check(result.report, 'java')).toMatchObject({ status: 'pass', version: '21.0.5' });
    expect(check(result.report, 'gradle')).toMatchObject({ status: 'pass', version: '9.1.0' });
    expect(check(result.report, 'sdkRoot')).toMatchObject({ status: 'pass', path: sdkRoot });
  });

  it('reports the absolute Homebrew Gradle executable when bare Gradle is outside PATH', async () => {
    const sdkRoot = '/env/android-sdk';
    const gradlePath = '/opt/homebrew/bin/gradle';
    const fixture = createFixture({
      ...completeSdkFixture(sdkRoot),
      env: { PATH: '/usr/bin', ANDROID_HOME: sdkRoot },
      paths: [...(completeSdkFixture(sdkRoot).paths ?? []), gradlePath],
      gradlePath
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: true } });
    if (!result.ok) {
      return;
    }
    expect(check(result.report, 'gradle')).toMatchObject({
      status: 'pass',
      path: gradlePath,
      version: '9.1.0'
    });
    expect(fixture.calls).toContainEqual({
      file: gradlePath,
      args: ['--version'],
      env: fixture.dependencies.env
    });
  });

  it('fails Java when a runtime exists without javac', async () => {
    const sdkRoot = '/env/android-sdk';
    const fixture = createFixture({
      ...completeSdkFixture(sdkRoot),
      env: { ANDROID_HOME: sdkRoot },
      javaVersion: '21.0.5',
      javacVersion: null
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'java')).toMatchObject({
      status: 'fail',
      version: '21.0.5',
      nextAction: expect.any(String)
    });
  });

  it('fails Java when javac is below the JDK 17 floor', async () => {
    const sdkRoot = '/env/android-sdk';
    const fixture = createFixture({
      ...completeSdkFixture(sdkRoot),
      env: { ANDROID_HOME: sdkRoot },
      javaVersion: '21.0.5',
      javacVersion: '11.0.25'
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'java')).toMatchObject({ status: 'fail', nextAction: expect.any(String) });
  });

  it('fails Java when java and javac major versions are incompatible', async () => {
    const sdkRoot = '/env/android-sdk';
    const fixture = createFixture({
      ...completeSdkFixture(sdkRoot),
      env: { ANDROID_HOME: sdkRoot },
      javaVersion: '21.0.5',
      javacVersion: '17.0.12'
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'java')).toMatchObject({ status: 'fail', nextAction: expect.any(String) });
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

  it('resolves Android tools from inherited PATH before SDK fallbacks', async () => {
    const sdkRoot = '/env/android-sdk';
    const pathDirectory = '/Users/tester/.asdf/shims';
    const sdk = withoutSdkToolExecutables(sdkRoot);
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot, PATH: `${pathDirectory}:/usr/bin` },
      paths: [...(sdk.paths ?? []), ...['adb', 'emulator', 'sdkmanager', 'avdmanager'].map((name) => join(pathDirectory, name))]
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: true } });
    if (!result.ok) {
      return;
    }

    for (const id of ['adb', 'emulator', 'sdkmanager', 'avdmanager']) {
      expect(check(result.report, id)).toMatchObject({ status: 'pass', path: join(pathDirectory, id) });
    }
  });

  it('resolves Android tools from Homebrew bin paths before SDK fallbacks', async () => {
    const sdkRoot = '/env/android-sdk';
    const homebrewBin = '/opt/homebrew/bin';
    const sdk = withoutSdkToolExecutables(sdkRoot);
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot, PATH: '/usr/bin' },
      paths: [...(sdk.paths ?? []), ...['adb', 'emulator', 'sdkmanager', 'avdmanager'].map((name) => join(homebrewBin, name))]
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({ ok: true, report: { healthy: true } });
    if (!result.ok) {
      return;
    }

    for (const id of ['adb', 'emulator', 'sdkmanager', 'avdmanager']) {
      expect(check(result.report, id)).toMatchObject({ status: 'pass', path: join(homebrewBin, id) });
    }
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

  it('accepts the exact SHA-1 token derived from decoded installed-package license text', async () => {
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

  it('rejects a different valid 40-hex token for the referenced package license', async () => {
    const sdkRoot = '/env/android-sdk';
    const sdk = completeSdkFixture(sdkRoot);
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot },
      texts: {
        ...sdk.texts,
        [join(sdkRoot, 'licenses', ANDROID_SDK_LICENSE_ID)]: DIFFERENT_VALID_LICENSE_TOKEN
      }
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'licenses')).toMatchObject({
      status: 'fail',
      nextAction: expect.any(String)
    });
  });

  it('rejects installed package metadata with an unresolved license reference', async () => {
    const sdkRoot = '/env/android-sdk';
    const sdk = completeSdkFixture(sdkRoot);
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot },
      texts: {
        ...sdk.texts,
        [join(sdkRoot, 'platforms', 'android-36.1', 'package.xml')]: platformPackageXml('missing-license')
      }
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'licenses')).toMatchObject({ status: 'fail', nextAction: expect.any(String) });
  });

  it('rejects missing metadata for an installed required platform', async () => {
    const sdkRoot = '/env/android-sdk';
    const sdk = completeSdkFixture(sdkRoot);
    const metadataPath = join(sdkRoot, 'platforms', 'android-36.1', 'package.xml');
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot },
      paths: sdk.paths?.filter((path) => path !== metadataPath)
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'licenses')).toMatchObject({ status: 'fail', nextAction: expect.any(String) });
  });

  it('rejects missing package metadata when required build-tools is installed', async () => {
    const sdkRoot = '/env/android-sdk';
    const sdk = completeSdkFixture(sdkRoot);
    const metadataPath = join(sdkRoot, 'build-tools', '36.0.0', 'package.xml');
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot },
      paths: sdk.paths?.filter((path) => path !== metadataPath)
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'buildTools')).toMatchObject({ status: 'fail', nextAction: expect.any(String) });
    expect(check(result.report, 'licenses')).toMatchObject({ status: 'fail', nextAction: expect.any(String) });
  });

  it('rejects malformed Android SDK license tokens', async () => {
    const sdkRoot = '/env/android-sdk';
    const sdk = completeSdkFixture(sdkRoot);
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot },
      texts: {
        ...sdk.texts,
        [join(sdkRoot, 'licenses', 'android-sdk-license')]: 'accepted-but-not-a-hash',
        [join(sdkRoot, 'licenses', 'android-sdk-preview-license')]: '84831b94'
      }
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'licenses')).toMatchObject({
      status: 'fail',
      nextAction: expect.any(String)
    });
  });

  it('rejects a missing token in a required Android SDK license file', async () => {
    const sdkRoot = '/env/android-sdk';
    const sdk = completeSdkFixture(sdkRoot);
    const fixture = createFixture({
      ...sdk,
      env: { ANDROID_HOME: sdkRoot },
      texts: {
        ...sdk.texts,
        [join(sdkRoot, 'licenses', ANDROID_SDK_LICENSE_ID)]: '\n'
      }
    });

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(check(result.report, 'licenses')).toMatchObject({
      status: 'fail',
      nextAction: expect.any(String)
    });
  });

  it('returns ENVIRONMENT_INVALID for a malformed explicit SDK root', async () => {
    const fixture = createFixture();

    const result = await runAndroidDoctor({ sdkRoot: '  \t' }, fixture.dependencies);

    expect(result).toMatchObject({
      ok: false,
      classification: 'ENVIRONMENT_INVALID',
      command: 'android_doctor',
      nextActions: [expect.any(String)]
    });
    expect(fixture.calls).toEqual([]);
  });

  it('returns ENVIRONMENT_INVALID when an internal filesystem probe throws', async () => {
    const fixture = createFixture();
    fixture.dependencies.pathExists = () => {
      throw new Error('injected probe failure');
    };

    const result = await runAndroidDoctor(undefined, fixture.dependencies);

    expect(result).toMatchObject({
      ok: false,
      classification: 'ENVIRONMENT_INVALID',
      command: 'android_doctor',
      stderrTail: expect.stringContaining('injected probe failure'),
      nextActions: [expect.any(String)]
    });
  });
});
