import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectPerformanceGradle } from '../src/project/performanceGradle.js';
import { scaffoldComposeApp, type ScaffoldCommandRunner } from '../src/project/scaffold.js';
import { scaffoldFileSystem } from '../src/project/scaffoldFs.js';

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
    expect(activity).toContain('enableEdgeToEdge()');
    expect(activity).toContain('WindowInsets.safeDrawing');
    expect(activity).toContain('.windowInsetsPadding(');
    expect(activity.match(/WindowInsets\.safeDrawing/g)).toHaveLength(1);
    expect(activity).toContain('testTagsAsResourceId = true');
    for (const tag of ['title', 'name_input', 'advance_button', 'status', 'media_fixture', 'glass_fallback']) {
      expect(activity).toContain(`testTag("${tag}")`);
    }
    expect(activity).toContain('rememberSaveable { mutableStateOf("") }');
    expect(activity).toContain('rememberSaveable { mutableStateOf(false) }');
    expect(activity).toContain('fun fixtureStatus(advanced: Boolean): String =');
    expect(activity).toContain('Text(fixtureStatus(advanced), Modifier.testTag("status"))');
    expect(activity).not.toContain('Text(if (advanced) "Advanced" else "Ready"');

    const unitTest = readFileSync(
      resolve(input.destination, 'app/src/test/java/com/example/portfixture/PortFixtureUnitTest.kt'),
      'utf8'
    );
    expect(unitTest).toContain('assertEquals("Ready", fixtureStatus(false))');
    expect(unitTest).toContain('assertEquals("Advanced", fixtureStatus(true))');
    expect(unitTest).not.toContain('assertEquals("Ready", "Ready")');

    const instrumentedTest = readFileSync(
      resolve(
        input.destination,
        'app/src/androidTest/java/com/example/portfixture/PortFixtureInstrumentedTest.kt'
      ),
      'utf8'
    );
    expect(instrumentedTest).not.toContain('import androidx.compose.ui.test.assertExists');
    expect(instrumentedTest).toContain('onNodeWithTag("title").assertExists()');
    expect(instrumentedTest).toContain('onNodeWithTag("name_input").performTextInput("Codex")');
    expect(instrumentedTest).toContain('onNodeWithTag("advance_button").performClick()');
    expect(instrumentedTest).toContain('onNodeWithText("Advanced").assertExists()');
    expect(existsSync(resolve(input.destination, 'local.properties'))).toBe(false);
  });

  it('uses the same absolute Homebrew Gradle resolution that doctor reports healthy', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const gradlePath = '/opt/homebrew/bin/gradle';
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run, {
      env: { PATH: '/usr/bin' },
      pathExists: (path) => path === gradlePath,
      platform: 'darwin'
    });

    expect(result.ok).toBe(true);
    expect(run).toHaveBeenCalledWith(
      gradlePath,
      ['wrapper', '--gradle-version', '9.1.0', '--distribution-type', 'bin'],
      expect.objectContaining({ cwd: expect.any(String) })
    );
  });

  it('accepts an existing empty destination', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    mkdirSync(input.destination);

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());

    expect(result.ok).toBe(true);
    expect(existsSync(resolve(input.destination, 'settings.gradle.kts'))).toBe(true);
  });

  it('rejects replacement of an initially approved empty destination', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    mkdirSync(input.destination);
    const initialStats = lstatSync(input.destination, { bigint: true });
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const run = successfulWrapperRunner(() => {
      rmdirSync(input.destination);
      mkdirSync(input.destination);
      const stats = lstatSync(input.destination, { bigint: true });
      replacementIdentity = { dev: stats.dev, ino: stats.ino };
    });

    const result = await scaffoldComposeApp(input, run);

    const finalStats = lstatSync(input.destination, { bigint: true });
    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(finalStats.ino).not.toBe(initialStats.ino);
    expect(readdirSync(input.destination)).toEqual([]);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('rejects replacement after final validation but before root identity capture', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    mkdirSync(input.destination);
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const capturePathIdentity = scaffoldFileSystem.capturePathIdentity.bind(scaffoldFileSystem);
    let replaced = false;
    const captureSpy = vi.spyOn(scaffoldFileSystem, 'capturePathIdentity').mockImplementation((path) => {
      if (path === input.destination && !replaced) {
        replaced = true;
        rmdirSync(path);
        mkdirSync(path);
        const stats = lstatSync(path, { bigint: true });
        replacementIdentity = { dev: stats.dev, ino: stats.ino };
      }
      return capturePathIdentity(path);
    });

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());
    captureSpy.mockRestore();

    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    const finalStats = lstatSync(input.destination, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readdirSync(input.destination)).toEqual([]);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('rejects replacement after claiming an initially absent destination', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const capturePathIdentity = scaffoldFileSystem.capturePathIdentity.bind(scaffoldFileSystem);
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const captureSpy = vi.spyOn(scaffoldFileSystem, 'capturePathIdentity').mockImplementation((path) => {
      if (path === input.destination && replacementIdentity === undefined) {
        rmdirSync(path);
        mkdirSync(path);
        const stats = lstatSync(path, { bigint: true });
        replacementIdentity = { dev: stats.dev, ino: stats.ino };
      }
      return capturePathIdentity(path);
    });

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());
    captureSpy.mockRestore();

    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    const finalStats = lstatSync(input.destination, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readdirSync(input.destination)).toEqual([]);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('rejects an empty destination created after an initially absent snapshot', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let externalIdentity: { dev: bigint; ino: bigint } | undefined;
    const run = successfulWrapperRunner(() => {
      mkdirSync(input.destination);
      const stats = lstatSync(input.destination, { bigint: true });
      externalIdentity = { dev: stats.dev, ino: stats.ino };
    });

    const result = await scaffoldComposeApp(input, run);

    const finalStats = lstatSync(input.destination, { bigint: true });
    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(externalIdentity);
    expect(readdirSync(input.destination)).toEqual([]);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('does not copy a persistent staging replacement introduced before materialization', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const capturePathIdentity = scaffoldFileSystem.capturePathIdentity.bind(scaffoldFileSystem);
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    let replaced = false;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
    });
    const captureSpy = vi.spyOn(scaffoldFileSystem, 'capturePathIdentity').mockImplementation((path) => {
      if (path === input.destination && stagingPath && !replaced) {
        replaced = true;
        const sourcePath = resolve(stagingPath, '.gitignore');
        unlinkSync(sourcePath);
        writeFileSync(sourcePath, 'external replacement');
        const stats = lstatSync(sourcePath, { bigint: true });
        replacementIdentity = { dev: stats.dev, ino: stats.ino };
      }
      return capturePathIdentity(path);
    });

    const result = await scaffoldComposeApp(input, run);
    captureSpy.mockRestore();

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(existsSync(input.destination)).toBe(false);
    expect(stagingPath).toBeDefined();
    const sourcePath = resolve(stagingPath!, '.gitignore');
    const finalStats = lstatSync(sourcePath, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readFileSync(sourcePath, 'utf8')).toBe('external replacement');
  });

  it('fails closed when a staging source is replaced inside the descriptor read boundary', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const readDescriptor = scaffoldFileSystem.readDescriptor.bind(scaffoldFileSystem);
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    let replaced = false;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
    });
    const readSpy = vi.spyOn(scaffoldFileSystem, 'readDescriptor').mockImplementation((descriptor) => {
      const contents = readDescriptor(descriptor);
      if (!replaced) {
        replaced = true;
        const sourcePath = resolve(stagingPath!, '.gitignore');
        unlinkSync(sourcePath);
        writeFileSync(sourcePath, 'external during read', { flag: 'wx' });
        const stats = lstatSync(sourcePath, { bigint: true });
        replacementIdentity = { dev: stats.dev, ino: stats.ino };
      }
      return contents;
    });

    const result = await scaffoldComposeApp(input, run);
    readSpy.mockRestore();

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(replaced).toBe(true);
    expect(existsSync(input.destination)).toBe(false);
    expect(stagingPath).toBeDefined();
    expect(stagingEntries(tempDir, input.destination)).toEqual([basename(stagingPath!)]);
    const sourcePath = resolve(stagingPath!, '.gitignore');
    const finalStats = lstatSync(sourcePath, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readFileSync(sourcePath, 'utf8')).toBe('external during read');
  });

  it('rolls back only its own paths when a child appears after the final safety check', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let externalRootIdentity: { dev: bigint; ino: bigint } | undefined;
    let externalFileIdentity: { dev: bigint; ino: bigint } | undefined;

    const openExclusiveFile = scaffoldFileSystem.openExclusiveFile.bind(scaffoldFileSystem);
    const openSpy = vi.spyOn(scaffoldFileSystem, 'openExclusiveFile').mockImplementation((outputPath, mode) => {
      if (outputPath === resolve(input.destination, 'settings.gradle.kts')) {
        const rootStats = lstatSync(input.destination, { bigint: true });
        externalRootIdentity = { dev: rootStats.dev, ino: rootStats.ino };
        writeFileSync(outputPath, 'external', { flag: 'wx' });
        const fileStats = lstatSync(outputPath, { bigint: true });
        externalFileIdentity = { dev: fileStats.dev, ino: fileStats.ino };
      }

      return openExclusiveFile(outputPath, mode);
    });

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());
    openSpy.mockRestore();

    const finalRootStats = lstatSync(input.destination, { bigint: true });
    const finalFileStats = lstatSync(resolve(input.destination, 'settings.gradle.kts'), { bigint: true });
    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect(existsSync(resolve(input.destination, '.gitignore'))).toBe(false);
    expect(readFileSync(resolve(input.destination, 'settings.gradle.kts'), 'utf8')).toBe('external');
    expect({ dev: finalRootStats.dev, ino: finalRootStats.ino }).toEqual(externalRootIdentity);
    expect({ dev: finalFileStats.dev, ino: finalFileStats.ino }).toEqual(externalFileIdentity);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('does not adopt a file that replaces a materialized path before ownership is recorded', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let externalIdentity: { dev: bigint; ino: bigint } | undefined;
    const outputPath = resolve(input.destination, '.gitignore');
    const openExclusiveFile = scaffoldFileSystem.openExclusiveFile.bind(scaffoldFileSystem);
    const writeDescriptor = scaffoldFileSystem.writeDescriptor.bind(scaffoldFileSystem);
    let targetDescriptor: number | undefined;
    const openSpy = vi.spyOn(scaffoldFileSystem, 'openExclusiveFile').mockImplementation((path, mode) => {
      const descriptor = openExclusiveFile(path, mode);
      if (path === outputPath) {
        targetDescriptor = descriptor;
      }

      return descriptor;
    });
    const writeSpy = vi.spyOn(scaffoldFileSystem, 'writeDescriptor').mockImplementation((descriptor, contents) => {
      writeDescriptor(descriptor, contents);
      if (descriptor === targetDescriptor) {
        unlinkSync(outputPath);
        writeFileSync(outputPath, 'external', { flag: 'wx' });
        const stats = lstatSync(outputPath, { bigint: true });
        externalIdentity = { dev: stats.dev, ino: stats.ino };
      }
    });

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());
    openSpy.mockRestore();
    writeSpy.mockRestore();

    const finalStats = lstatSync(outputPath, { bigint: true });
    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect(readFileSync(outputPath, 'utf8')).toBe('external');
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(externalIdentity);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('closes an exclusive descriptor and rolls back when its write fails', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const outputPath = resolve(input.destination, '.gitignore');
    const openExclusiveFile = scaffoldFileSystem.openExclusiveFile.bind(scaffoldFileSystem);
    const writeDescriptor = scaffoldFileSystem.writeDescriptor.bind(scaffoldFileSystem);
    const closeDescriptor = scaffoldFileSystem.closeDescriptor.bind(scaffoldFileSystem);
    let targetDescriptor: number | undefined;
    const closedDescriptors: number[] = [];
    const openSpy = vi.spyOn(scaffoldFileSystem, 'openExclusiveFile').mockImplementation((path, mode) => {
      const descriptor = openExclusiveFile(path, mode);
      if (path === outputPath) {
        targetDescriptor = descriptor;
      }
      return descriptor;
    });
    const writeSpy = vi.spyOn(scaffoldFileSystem, 'writeDescriptor').mockImplementation((descriptor, contents) => {
      if (descriptor === targetDescriptor) {
        throw new Error('simulated descriptor write failure');
      }
      writeDescriptor(descriptor, contents);
    });
    const closeSpy = vi.spyOn(scaffoldFileSystem, 'closeDescriptor').mockImplementation((descriptor) => {
      closedDescriptors.push(descriptor);
      closeDescriptor(descriptor);
    });

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());
    openSpy.mockRestore();
    writeSpy.mockRestore();
    closeSpy.mockRestore();

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(targetDescriptor).toBeDefined();
    expect(closedDescriptors).toContain(targetDescriptor);
    expect(existsSync(input.destination)).toBe(false);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('preserves a directory replaced after the practical mkdir identity boundary', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let externalRootIdentity: { dev: bigint; ino: bigint } | undefined;
    let externalDirectoryIdentity: { dev: bigint; ino: bigint } | undefined;

    const appPath = resolve(input.destination, 'app');
    const capturePathIdentity = scaffoldFileSystem.capturePathIdentity.bind(scaffoldFileSystem);
    let replaced = false;
    const captureSpy = vi.spyOn(scaffoldFileSystem, 'capturePathIdentity').mockImplementation((path) => {
      const identity = capturePathIdentity(path);
      if (path === appPath && !replaced) {
        replaced = true;
        const rootStats = lstatSync(input.destination, { bigint: true });
        externalRootIdentity = { dev: rootStats.dev, ino: rootStats.ino };
        rmdirSync(path);
        mkdirSync(path);
        writeFileSync(resolve(path, 'external.txt'), 'external');
        const directoryStats = lstatSync(path, { bigint: true });
        externalDirectoryIdentity = { dev: directoryStats.dev, ino: directoryStats.ino };
      }

      return identity;
    });

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());
    captureSpy.mockRestore();

    const finalRootStats = lstatSync(input.destination, { bigint: true });
    const finalDirectoryStats = lstatSync(resolve(input.destination, 'app'), { bigint: true });
    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect(existsSync(resolve(input.destination, '.gitignore'))).toBe(false);
    expect(readdirSync(resolve(input.destination, 'app'))).toEqual(['external.txt']);
    expect(readFileSync(resolve(input.destination, 'app/external.txt'), 'utf8')).toBe('external');
    expect({ dev: finalRootStats.dev, ino: finalRootStats.ino }).toEqual(externalRootIdentity);
    expect({ dev: finalDirectoryStats.dev, ino: finalDirectoryStats.ino }).toEqual(externalDirectoryIdentity);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('detects and preserves an unexpected empty directory created during materialization', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let externalRootIdentity: { dev: bigint; ino: bigint } | undefined;
    let externalDirectoryIdentity: { dev: bigint; ino: bigint } | undefined;

    const settingsPath = resolve(input.destination, 'settings.gradle.kts');
    const openExclusiveFile = scaffoldFileSystem.openExclusiveFile.bind(scaffoldFileSystem);
    const openSpy = vi.spyOn(scaffoldFileSystem, 'openExclusiveFile').mockImplementation((outputPath, mode) => {
      if (outputPath === settingsPath) {
        const rootStats = lstatSync(input.destination, { bigint: true });
        externalRootIdentity = { dev: rootStats.dev, ino: rootStats.ino };
        const externalDirectory = resolve(input.destination, 'external-empty');
        mkdirSync(externalDirectory);
        const directoryStats = lstatSync(externalDirectory, { bigint: true });
        externalDirectoryIdentity = { dev: directoryStats.dev, ino: directoryStats.ino };
      }

      return openExclusiveFile(outputPath, mode);
    });

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());
    openSpy.mockRestore();

    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    const finalRootStats = lstatSync(input.destination, { bigint: true });
    const finalDirectoryStats = lstatSync(resolve(input.destination, 'external-empty'), { bigint: true });
    expect(readdirSync(input.destination)).toEqual(['external-empty']);
    expect({ dev: finalRootStats.dev, ino: finalRootStats.ino }).toEqual(externalRootIdentity);
    expect({ dev: finalDirectoryStats.dev, ino: finalDirectoryStats.ino }).toEqual(externalDirectoryIdentity);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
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

  it('rejects a dangling destination symlink before invoking Gradle', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const missingTarget = resolve(tempDir, 'missing-target');
    symlinkSync(missingTarget, input.destination, 'dir');
    const symlinkIdentity = lstatSync(input.destination, { bigint: true });
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);

    const finalIdentity = lstatSync(input.destination, { bigint: true });
    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect(run).not.toHaveBeenCalled();
    expect(lstatSync(input.destination).isSymbolicLink()).toBe(true);
    expect(existsSync(missingTarget)).toBe(false);
    expect({ dev: finalIdentity.dev, ino: finalIdentity.ino }).toEqual({
      dev: symlinkIdentity.dev,
      ino: symlinkIdentity.ino
    });
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('rejects a directory-target destination symlink before invoking Gradle', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const target = resolve(tempDir, 'external-target');
    mkdirSync(target);
    symlinkSync(target, input.destination, 'dir');
    const symlinkIdentity = lstatSync(input.destination, { bigint: true });
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);

    const finalIdentity = lstatSync(input.destination, { bigint: true });
    expect(result).toMatchObject({ ok: false, classification: 'SCAFFOLD_DESTINATION_NOT_EMPTY' });
    expect(run).not.toHaveBeenCalled();
    expect(lstatSync(input.destination).isSymbolicLink()).toBe(true);
    expect(readdirSync(target)).toEqual([]);
    expect({ dev: finalIdentity.dev, ino: finalIdentity.ino }).toEqual({
      dev: symlinkIdentity.dev,
      ino: symlinkIdentity.ino
    });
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

  it('preserves an external collision when atomic staging creation fails', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const collisionPath = resolve(tempDir, 'PortFixture.tmp-external');
    const run = successfulWrapperRunner();
    const createSpy = vi.spyOn(scaffoldFileSystem, 'createStagingDirectory').mockImplementation(() => {
      mkdirSync(collisionPath);
      writeFileSync(resolve(collisionPath, 'external.txt'), 'external');
      throw Object.assign(new Error('simulated staging collision'), { code: 'EEXIST' });
    });

    const result = await scaffoldComposeApp(input, run);
    createSpy.mockRestore();

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(run).not.toHaveBeenCalled();
    expect(existsSync(input.destination)).toBe(false);
    expect(readFileSync(resolve(collisionPath, 'external.txt'), 'utf8')).toBe('external');
    expect(stagingEntries(tempDir, input.destination)).toEqual(['PortFixture.tmp-external']);
  });

  it('rejects a staging replacement before caller-side ownership checks', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const createStagingDirectory = scaffoldFileSystem.createStagingDirectory.bind(scaffoldFileSystem);
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const createSpy = vi.spyOn(scaffoldFileSystem, 'createStagingDirectory').mockImplementation((prefix) => {
      const created = createStagingDirectory(prefix) as
        | string
        | { path: string; identity: { dev: bigint; ino: bigint } };
      stagingPath = typeof created === 'string' ? created : created.path;
      rmSync(stagingPath, { recursive: true, force: true });
      mkdirSync(stagingPath);
      writeFileSync(resolve(stagingPath, 'external.txt'), 'external');
      const stats = lstatSync(stagingPath, { bigint: true });
      replacementIdentity = { dev: stats.dev, ino: stats.ino };
      return created as ReturnType<typeof scaffoldFileSystem.createStagingDirectory>;
    });
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);
    createSpy.mockRestore();

    expect(result).toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('Staging directory identity changed before scaffold generation.')
    });
    expect(run).not.toHaveBeenCalled();
    expect(stagingPath).toBeDefined();
    const finalStats = lstatSync(stagingPath!, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readdirSync(stagingPath!)).toEqual(['external.txt']);
    expect(readFileSync(resolve(stagingPath!, 'external.txt'), 'utf8')).toBe('external');
    expect(existsSync(input.destination)).toBe(false);
  });

  it('rejects a staging root replacement after child directory creation', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const createStagingDirectory = scaffoldFileSystem.createStagingDirectory.bind(scaffoldFileSystem);
    const capturePathIdentity = scaffoldFileSystem.capturePathIdentity.bind(scaffoldFileSystem);
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const createSpy = vi.spyOn(scaffoldFileSystem, 'createStagingDirectory').mockImplementation((prefix) => {
      const created = createStagingDirectory(prefix);
      stagingPath = created.path;
      return created;
    });
    const captureSpy = vi.spyOn(scaffoldFileSystem, 'capturePathIdentity').mockImplementation((path) => {
      const identity = capturePathIdentity(path);
      const finalDirectory = stagingPath
        ? resolve(
            stagingPath,
            'app/src/main/java/com/example/portfixture/ui/theme'
          )
        : undefined;
      if (path === finalDirectory && replacementIdentity === undefined) {
        rmSync(stagingPath!, { recursive: true, force: true });
        mkdirSync(stagingPath!);
        writeFileSync(resolve(stagingPath!, 'external.txt'), 'external');
        const stats = lstatSync(stagingPath!, { bigint: true });
        replacementIdentity = { dev: stats.dev, ino: stats.ino };
      }
      return identity;
    });
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);
    createSpy.mockRestore();
    captureSpy.mockRestore();

    expect(result).toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('Directory identity changed immediately after creation:')
    });
    expect(run).not.toHaveBeenCalled();
    expect(stagingPath).toBeDefined();
    const finalStats = lstatSync(stagingPath!, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readdirSync(stagingPath!)).toEqual(['external.txt']);
    expect(readFileSync(resolve(stagingPath!, 'external.txt'), 'utf8')).toBe('external');
    expect(existsSync(input.destination)).toBe(false);
  });

  it('rejects a staging root replacement during descriptor-owned template creation', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const createStagingDirectory = scaffoldFileSystem.createStagingDirectory.bind(scaffoldFileSystem);
    const openExclusiveFile = scaffoldFileSystem.openExclusiveFile.bind(scaffoldFileSystem);
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const createSpy = vi.spyOn(scaffoldFileSystem, 'createStagingDirectory').mockImplementation((prefix) => {
      const created = createStagingDirectory(prefix);
      stagingPath = created.path;
      return created;
    });
    const openSpy = vi.spyOn(scaffoldFileSystem, 'openExclusiveFile').mockImplementation((path, mode) => {
      if (replacementIdentity === undefined) {
        rmSync(stagingPath!, { recursive: true, force: true });
        mkdirSync(stagingPath!);
        writeFileSync(resolve(stagingPath!, 'external.txt'), 'external');
        const stats = lstatSync(stagingPath!, { bigint: true });
        replacementIdentity = { dev: stats.dev, ino: stats.ino };
      }
      return openExclusiveFile(path, mode);
    });
    const run = successfulWrapperRunner();

    const result = await scaffoldComposeApp(input, run);
    createSpy.mockRestore();
    openSpy.mockRestore();

    expect(result).toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('Staging directory identity changed during template generation.')
    });
    expect(run).not.toHaveBeenCalled();
    expect(stagingPath).toBeDefined();
    const finalStats = lstatSync(stagingPath!, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readdirSync(stagingPath!)).toEqual(['external.txt']);
    expect(readFileSync(resolve(stagingPath!, 'external.txt'), 'utf8')).toBe('external');
    expect(existsSync(input.destination)).toBe(false);
  });

  it('preserves a staging directory replacement during cleanup', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      rmSync(cwd, { recursive: true, force: true });
      mkdirSync(cwd);
      writeFileSync(resolve(cwd, 'external.txt'), 'external');
      const stats = lstatSync(cwd, { bigint: true });
      replacementIdentity = { dev: stats.dev, ino: stats.ino };
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result.ok).toBe(false);
    expect(stagingPath).toBeDefined();
    expect(existsSync(stagingPath!)).toBe(true);
    const finalStats = lstatSync(stagingPath!, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readFileSync(resolve(stagingPath!, 'external.txt'), 'utf8')).toBe('external');
    expect(existsSync(input.destination)).toBe(false);
  });

  it('does not recurse into an owned cache path beneath a replaced staging root', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    let cacheIdentity: { dev: bigint; ino: bigint } | undefined;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      const movedOriginal = `${cwd}.original`;
      renameSync(cwd, movedOriginal);
      mkdirSync(cwd);
      renameSync(resolve(movedOriginal, '.gradle'), resolve(cwd, '.gradle'));
      writeFileSync(resolve(cwd, '.gradle/external.txt'), 'external');
      const rootStats = lstatSync(cwd, { bigint: true });
      const cacheStats = lstatSync(resolve(cwd, '.gradle'), { bigint: true });
      replacementIdentity = { dev: rootStats.dev, ino: rootStats.ino };
      cacheIdentity = { dev: cacheStats.dev, ino: cacheStats.ino };
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result.ok).toBe(false);
    expect(stagingPath).toBeDefined();
    const finalRootStats = lstatSync(stagingPath!, { bigint: true });
    const finalCacheStats = lstatSync(resolve(stagingPath!, '.gradle'), { bigint: true });
    expect({ dev: finalRootStats.dev, ino: finalRootStats.ino }).toEqual(replacementIdentity);
    expect({ dev: finalCacheStats.dev, ino: finalCacheStats.ino }).toEqual(cacheIdentity);
    expect(readFileSync(resolve(stagingPath!, '.gradle/external.txt'), 'utf8')).toBe('external');
    expect(existsSync(input.destination)).toBe(false);
  });

  it('cleans regular cache descendants written by the selected Gradle runner', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let stagingPath: string | undefined;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      mkdirSync(resolve(cwd, '.gradle/runner-state'));
      writeFileSync(resolve(cwd, '.gradle/runner-state/cache.bin'), 'runner output');
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result.ok).toBe(true);
    expect(stagingPath).toBeDefined();
    expect(existsSync(stagingPath!)).toBe(false);
    expect(existsSync(resolve(input.destination, '.gradle'))).toBe(false);
    expect(stagingEntries(tempDir, input.destination)).toEqual([]);
  });

  it('does not follow a symlink written inside the private Gradle cache', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const externalTarget = resolve(tempDir, 'external-cache-target');
    mkdirSync(externalTarget);
    writeFileSync(resolve(externalTarget, 'external.txt'), 'external');
    let stagingPath: string | undefined;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      symlinkSync(externalTarget, resolve(cwd, '.gradle/runner-link'), 'dir');
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(readFileSync(resolve(externalTarget, 'external.txt'), 'utf8')).toBe('external');
    expect(stagingPath).toBeDefined();
    expect(lstatSync(resolve(stagingPath!, '.gradle/runner-link')).isSymbolicLink()).toBe(true);
    expect(existsSync(input.destination)).toBe(false);
  });

  it('preserves a staging symlink replacement without following its target', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const externalTarget = resolve(tempDir, 'external-staging-target');
    mkdirSync(externalTarget);
    writeFileSync(resolve(externalTarget, 'external.txt'), 'external');
    let stagingPath: string | undefined;
    let replacementIdentity: { dev: bigint; ino: bigint } | undefined;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      rmSync(cwd, { recursive: true, force: true });
      symlinkSync(externalTarget, cwd, 'dir');
      const stats = lstatSync(cwd, { bigint: true });
      replacementIdentity = { dev: stats.dev, ino: stats.ino };
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result.ok).toBe(false);
    expect(stagingPath).toBeDefined();
    expect(existsSync(stagingPath!)).toBe(true);
    expect(lstatSync(stagingPath!).isSymbolicLink()).toBe(true);
    const finalStats = lstatSync(stagingPath!, { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(replacementIdentity);
    expect(readFileSync(resolve(externalTarget, 'external.txt'), 'utf8')).toBe('external');
    expect(existsSync(input.destination)).toBe(false);
  });

  it.runIf(process.platform !== 'win32')('does not chmod through a replaced wrapper symlink', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const externalTarget = resolve(tempDir, 'external-wrapper-target');
    writeFileSync(externalTarget, 'external');
    chmodSync(externalTarget, 0o600);
    let stagingPath: string | undefined;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      unlinkSync(resolve(cwd, 'gradlew'));
      symlinkSync(externalTarget, resolve(cwd, 'gradlew'));
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result.ok).toBe(false);
    expect(statSync(externalTarget).mode & 0o777).toBe(0o600);
    expect(readFileSync(externalTarget, 'utf8')).toBe('external');
    expect(stagingPath).toBeDefined();
    expect(lstatSync(resolve(stagingPath!, 'gradlew')).isSymbolicLink()).toBe(true);
    expect(existsSync(input.destination)).toBe(false);
  });

  it.runIf(process.platform !== 'win32')('rejects wrapper symlink substitution at the inspection-open boundary', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    const movedWrapper = resolve(tempDir, 'moved-gradlew');
    const openExistingFile = scaffoldFileSystem.openExistingFile.bind(scaffoldFileSystem);
    let stagingPath: string | undefined;
    let substituted = false;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      chmodSync(resolve(cwd, 'gradlew'), 0o600);
    });
    const openSpy = vi.spyOn(scaffoldFileSystem, 'openExistingFile').mockImplementation((path) => {
      if (stagingPath && path === resolve(stagingPath, 'gradlew') && !substituted) {
        renameSync(path, movedWrapper);
        symlinkSync(movedWrapper, path);
        substituted = true;
      }
      return openExistingFile(path);
    });

    const result = await scaffoldComposeApp(input, run);
    openSpy.mockRestore();

    expect(result.ok).toBe(false);
    expect(substituted).toBe(true);
    expect(statSync(movedWrapper).mode & 0o777).toBe(0o600);
    expect(stagingPath).toBeDefined();
    expect(lstatSync(resolve(stagingPath!, 'gradlew')).isSymbolicLink()).toBe(true);
    expect(existsSync(input.destination)).toBe(false);
  });

  it('preserves an unexpected child inside an otherwise owned staging directory', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);
    let stagingPath: string | undefined;
    let externalIdentity: { dev: bigint; ino: bigint } | undefined;
    const run = successfulWrapperRunner((cwd) => {
      stagingPath = cwd;
      const externalPath = resolve(cwd, 'external.txt');
      writeFileSync(externalPath, 'external');
      const stats = lstatSync(externalPath, { bigint: true });
      externalIdentity = { dev: stats.dev, ino: stats.ino };
    });

    const result = await scaffoldComposeApp(input, run);

    expect(result.ok).toBe(false);
    expect(stagingPath).toBeDefined();
    expect(existsSync(stagingPath!)).toBe(true);
    const finalStats = lstatSync(resolve(stagingPath!, 'external.txt'), { bigint: true });
    expect({ dev: finalStats.dev, ino: finalStats.ino }).toEqual(externalIdentity);
    expect(readFileSync(resolve(stagingPath!, 'external.txt'), 'utf8')).toBe('external');
    expect(readdirSync(stagingPath!)).toEqual(['external.txt']);
    expect(existsSync(input.destination)).toBe(false);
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

  it('emits the exact Gradle/AGP/JDK fixture tuple accepted by performance setup', async () => {
    const tempDir = createTempDir();
    const input = fixtureInput(tempDir);

    const result = await scaffoldComposeApp(input, successfulWrapperRunner());

    expect(result.ok).toBe(true);
    expect(inspectPerformanceGradle({ cwd: input.destination })).toMatchObject({
      state: 'accepted',
      compatibility: {
        state: 'supported_layout',
        gradleVersion: '9.1.0',
        agpVersion: '9.0.1',
        requiredJdk: 17,
        macrobenchmarkVersion: '1.5.0-alpha07',
        baselineProfilePluginVersion: '1.5.0-alpha07',
        profileInstallerVersion: '1.4.1'
      }
    });
  });
});
