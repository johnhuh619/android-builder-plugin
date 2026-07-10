import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scaffoldComposeApp, type ScaffoldCommandRunner } from '../src/project/scaffold.js';

const expectedFiles = [
  '.gitignore',
  'app/build.gradle.kts',
  'app/src/androidTest/java/com/example/portfixture/PortFixtureInstrumentedTest.kt',
  'app/src/main/AndroidManifest.xml',
  'app/src/main/java/com/example/portfixture/MainActivity.kt',
  'app/src/main/java/com/example/portfixture/ui/theme/Theme.kt',
  'app/src/main/res/values/strings.xml',
  'app/src/main/res/values/themes.xml',
  'app/src/test/java/com/example/portfixture/PortFixtureUnitTest.kt',
  'build.gradle.kts',
  'gradle.properties',
  'gradle/libs.versions.toml',
  'gradle/wrapper/gradle-wrapper.jar',
  'gradle/wrapper/gradle-wrapper.properties',
  'gradlew',
  'gradlew.bat',
  'settings.gradle.kts'
];

const tempDirs: string[] = [];

function createTempDir(): string {
  const tempDir = mkdtempSync(join(tmpdir(), 'android-scaffold-'));
  tempDirs.push(tempDir);
  return tempDir;
}

function fixtureInput(tempDir: string, destination = resolve(tempDir, 'PortFixture')) {
  return {
    destination,
    projectName: 'PortFixture',
    applicationId: 'com.example.portfixture',
    packageName: 'com.example.portfixture'
  };
}

function writeFakeWrapper(cwd: string): void {
  mkdirSync(resolve(cwd, 'gradle/wrapper'), { recursive: true });
  writeFileSync(resolve(cwd, 'gradle/wrapper/gradle-wrapper.jar'), 'wrapper jar');
  writeFileSync(
    resolve(cwd, 'gradle/wrapper/gradle-wrapper.properties'),
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.1.0-bin.zip\n'
  );
  writeFileSync(resolve(cwd, 'gradlew'), '#!/bin/sh\n');
  writeFileSync(resolve(cwd, 'gradlew.bat'), '@rem Gradle wrapper\r\n');
}

function successfulWrapperRunner(onRun?: (cwd: string) => void): ScaffoldCommandRunner {
  return vi.fn(async (file, args, options) => {
    const cwd = options.cwd;
    if (!cwd) {
      throw new Error('Expected wrapper cwd');
    }

    writeFakeWrapper(cwd);
    onRun?.(cwd);
    return {
      ok: true as const,
      command: [file, ...args].join(' '),
      exitCode: 0 as const,
      stdout: '',
      stderr: ''
    };
  });
}

function stagingEntries(tempDir: string, destination: string): string[] {
  const stagingPrefix = `${basename(destination)}.tmp-`;
  return readdirSync(tempDir).filter((entry) => entry.startsWith(stagingPrefix));
}

afterEach(() => {
  for (const tempDir of tempDirs.splice(0)) {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

describe('scaffoldComposeApp', () => {
  it('generates the locked Compose project in sorted file order', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);

    expect(result).toMatchObject({
      ok: true,
      destination: input.destination,
      files: expectedFiles,
      versions: {
        gradle: '9.1.0',
        agp: '9.0.1',
        kotlin: '2.2.10',
        composeBom: '2026.04.01',
        media3: '1.10.1',
        compileSdk: '36.1',
        targetSdk: 36,
        minSdk: 23,
        jdk: 17
      }
    });
    expect(run).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledWith(
      'gradle',
      ['wrapper', '--gradle-version', '9.1.0', '--distribution-type', 'bin'],
      expect.objectContaining({ cwd: expect.stringContaining(`${basename(input.destination)}.tmp-`) })
    );
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);

    const catalog = readFileSync(resolve(input.destination, 'gradle/libs.versions.toml'), 'utf8');
    expect(catalog).toContain('agp = "9.0.1"');
    expect(catalog).toContain('kotlin = "2.2.10"');
    expect(catalog).toContain('compose-bom = "2026.04.01"');
    expect(catalog).toContain('activity-compose = "1.12.4"');
    expect(catalog).toContain('lifecycle = "2.10.0"');
    expect(catalog).toContain('navigation-compose = "2.9.8"');
    expect(catalog).toContain('media3 = "1.10.1"');
    expect(catalog).toContain('junit4 = "4.13.2"');
    expect(catalog).toContain('androidx-junit = "1.3.0"');
    expect(catalog).toContain('espresso = "3.7.0"');
    expect(catalog).toContain('android-application = { id = "com.android.application", version.ref = "agp" }');
    expect(catalog).toContain(
      'compose-compiler = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }'
    );
    expect(catalog).not.toContain('org.jetbrains.kotlin.android');

    const appBuild = readFileSync(resolve(input.destination, 'app/build.gradle.kts'), 'utf8');
    expect(appBuild).toContain('alias(libs.plugins.android.application)');
    expect(appBuild).toContain('alias(libs.plugins.compose.compiler)');
    expect(appBuild).not.toContain('org.jetbrains.kotlin.android');
    expect(appBuild).toContain('version = release(36)');
    expect(appBuild).toContain('minorApiLevel = 1');
    expect(appBuild).toContain('minSdk = 23');
    expect(appBuild).toContain('targetSdk = 36');
    expect(appBuild).toContain('compose = true');
    expect(appBuild).toContain('JavaVersion.VERSION_17');
    for (const dependency of [
      'platform(libs.androidx.compose.bom)',
      'libs.androidx.compose.material3',
      'libs.androidx.compose.foundation',
      'libs.androidx.activity.compose',
      'libs.androidx.lifecycle.runtime.compose',
      'libs.androidx.lifecycle.viewmodel.compose',
      'libs.androidx.navigation.compose',
      'libs.androidx.media3.exoplayer',
      'libs.androidx.media3.ui.compose',
      'libs.junit4',
      'libs.androidx.junit',
      'libs.androidx.espresso.core',
      'libs.androidx.compose.ui.test.junit4',
      'libs.androidx.compose.ui.test.manifest'
    ]) {
      expect(appBuild).toContain(dependency);
    }

    const activity = readFileSync(
      resolve(input.destination, 'app/src/main/java/com/example/portfixture/MainActivity.kt'),
      'utf8'
    );
    expect(activity).toContain('fun PortFixtureApp()');
    expect(activity).toContain('testTagsAsResourceId = true');
    for (const tag of ['title', 'name_input', 'advance_button', 'status', 'media_fixture', 'glass_fallback']) {
      expect(activity).toContain(`testTag("${tag}")`);
    }
    expect(activity).toContain('rememberSaveable { mutableStateOf("") }');
    expect(activity).toContain('rememberSaveable { mutableStateOf(false) }');

    const instrumentedTest = readFileSync(
      resolve(
        input.destination,
        'app/src/androidTest/java/com/example/portfixture/PortFixtureInstrumentedTest.kt'
      ),
      'utf8'
    );
    expect(instrumentedTest).toContain('onNodeWithTag("title").assertExists()');
    expect(instrumentedTest).toContain('onNodeWithTag("name_input").performTextInput("Codex")');
    expect(instrumentedTest).toContain('onNodeWithTag("advance_button").performClick()');
    expect(instrumentedTest).toContain('onNodeWithText("Advanced").assertExists()');
    expect(existsSync(resolve(input.destination, 'local.properties'))).toBe(false);
  });

  it('accepts an existing empty destination', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    mkdirSync(input.destination);

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());

    expect(result.ok).toBe(true);
    expect(existsSync(resolve(input.destination, 'settings.gradle.kts'))).toBe(true);
  });

  it('refuses a non-empty destination before invoking Gradle', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    mkdirSync(input.destination);
    writeFileSync(resolve(input.destination, 'keep.txt'), 'keep');
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);

    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect(run).not.toHaveBeenCalled();
    expect(readFileSync(resolve(input.destination, 'keep.txt'), 'utf8')).toBe('keep');
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it.each([
    ['project name', { projectName: '../PortFixture' }],
    ['application ID', { applicationId: 'com.example.bad-id' }],
    ['application ID segment', { applicationId: 'com._invalid' }],
    ['package name', { packageName: 'com.example.class' }]
  ])('rejects an invalid %s before creating staging files', async (_label, invalidInput) => {
    const tempDir = createTempDir();
    const input = { ...fixtureInput(tempDir), ...invalidInput };
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(run).not.toHaveBeenCalled();
    expect(existsSync(input.destination)).toBe(false);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('removes staging files when Gradle wrapper generation fails', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const run: ScaffoldCommandRunner = vi.fn(async () => ({
      ok: false,
      classification: 'COMMAND_FAILED',
      command: 'gradle wrapper',
      exitCode: 1,
      stdoutTail: '',
      stderrTail: 'wrapper failed',
      nextActions: []
    }));

    const result = await scaffoldComposeApp(input, run);

    expect(result).toMatchObject({ ok: false, stderrTail: 'wrapper failed' });
    expect(existsSync(input.destination)).toBe(false);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('preserves a destination populated by a concurrent writer during promotion', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const run = successfulWrapperRunner(() => {
      mkdirSync(input.destination);
      writeFileSync(resolve(input.destination, 'external.txt'), 'external');
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect(readFileSync(resolve(input.destination, 'external.txt'), 'utf8')).toBe('external');
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });
});
