import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  inspectPerformanceGradle,
  readPerformancePathText,
  scanStaticGradleBlocks,
  snapshotPerformancePath
} from '../src/project/performanceGradle.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-gradle-'));
  temporaryDirectories.push(directory);
  return directory;
}

function write(root: string, path: string, contents: string): void {
  const output = join(root, path);
  mkdirSync(join(output, '..'), { recursive: true });
  writeFileSync(output, contents, 'utf8');
}

function ktsSettings(): string {
  return [
    'pluginManagement {',
    '  repositories {',
    '    google()',
    '    mavenCentral()',
    '    gradlePluginPortal()',
    '  }',
    '}',
    'include(":app")'
  ].join('\n');
}

function catalog(): string {
  return [
    '[versions]',
    'agp = "9.0.1"',
    '',
    '[plugins]',
    'android-application = { id = "com.android.application", version.ref = "agp" }'
  ].join('\n');
}

function appKts(): string {
  return [
    'plugins {',
    '  alias(libs.plugins.android.application)',
    '}',
    '',
    'android {',
    '  namespace = "com.example.fixture"',
    '}',
    '',
    'dependencies {',
    '  implementation(platform(libs.androidx.compose.bom))',
    '  implementation(libs.androidx.activity.compose)',
    '}'
  ].join('\n');
}

function createKtsFixture(): string {
  const root = temporaryDirectory();
  write(root, 'settings.gradle.kts', ktsSettings());
  write(
    root,
    'build.gradle.kts',
    ['plugins {', '  alias(libs.plugins.android.application) apply false', '}'].join('\n')
  );
  write(root, 'gradle/libs.versions.toml', catalog());
  write(
    root,
    'gradle/wrapper/gradle-wrapper.properties',
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.1.0-bin.zip\n'
  );
  write(root, 'app/build.gradle.kts', appKts());
  return root;
}

function createGroovyFixture(): string {
  const root = temporaryDirectory();
  write(
    root,
    'settings.gradle',
    [
      'pluginManagement {',
      '  repositories {',
      '    google()',
      '    mavenCentral()',
      '    gradlePluginPortal()',
      '  }',
      '}',
      "include ':app'"
    ].join('\n')
  );
  write(
    root,
    'build.gradle',
    [
      'plugins {',
      "  id 'com.android.application' version '9.0.1' apply false",
      '}'
    ].join('\n')
  );
  write(
    root,
    'gradle/wrapper/gradle-wrapper.properties',
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.1.0-bin.zip\n'
  );
  write(
    root,
    'app/build.gradle',
    [
      'plugins {',
      "  id 'com.android.application'",
      '}',
      '',
      'android { namespace "com.example.fixture" }',
      '',
      'dependencies {',
      "  implementation 'androidx.core:core-ktx:1.16.0'",
      '}'
    ].join('\n')
  );
  return root;
}

describe('strict performance Gradle scanner', () => {
  it('locates one static plugins and dependencies block while ignoring comments and strings', () => {
    const result = scanStaticGradleBlocks([
      '// plugins { id("comment.only") }',
      'val description = "dependencies { implementation(\\\"fake\\\") }"',
      '/* plugins { id("also.fake") } */',
      'plugins {',
      '  id("com.android.application")',
      '}',
      'dependencies {',
      '  implementation(platform(libs.androidx.compose.bom))',
      '}'
    ].join('\n'));

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(result.blocks.map((block) => block.name)).toEqual(['plugins', 'dependencies']);
  });

  it('rejects a computed plugin declaration instead of treating it as static', () => {
    const result = scanStaticGradleBlocks([
      'plugins {',
      '  id(pluginId)',
      '}'
    ].join('\n'));

    expect(result).toEqual(expect.objectContaining({ ok: false, reason: expect.stringContaining('static') }));
  });

  it('rejects duplicate named Gradle blocks instead of choosing one', () => {
    const result = scanStaticGradleBlocks([
      'plugins { id("com.android.application") }',
      'plugins { id("androidx.baselineprofile") }'
    ].join('\n'));

    expect(result).toEqual(expect.objectContaining({ ok: false, reason: expect.stringContaining('exactly one') }));
  });

  it('snapshots regular files with JSON-safe identity and a byte hash', () => {
    const root = temporaryDirectory();
    const path = join(root, 'app', 'build.gradle.kts');
    const contents = 'plugins { id("com.android.application") }\n';
    write(root, 'app/build.gradle.kts', contents);

    const snapshot = snapshotPerformancePath(root, path);

    expect(snapshot).toMatchObject({
      path: resolve(path),
      exists: true,
      kind: 'file',
      mode: expect.any(Number),
      size: Buffer.byteLength(contents),
      sha256: createHash('sha256').update(contents, 'utf8').digest('hex')
    });
    if (!snapshot.exists) {
      throw new Error('expected existing snapshot');
    }
    expect(typeof snapshot.dev).toBe('string');
    expect(typeof snapshot.ino).toBe('string');
  });

  it.runIf(process.platform !== 'win32')('rejects a symlink in a path component before reading it', () => {
    const root = temporaryDirectory();
    const external = temporaryDirectory();
    write(external, 'build.gradle.kts', 'plugins { id("com.android.application") }\n');
    symlinkSync(external, join(root, 'linked-app'));

    expect(() => readPerformancePathText(root, join(root, 'linked-app', 'build.gradle.kts'))).toThrow(/symlink/i);
  });
});

describe('strict performance Gradle project inspection', () => {
  it('accepts the exact static scaffold-shaped KTS/catalog compatibility layout', () => {
    const root = createKtsFixture();

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({
      state: 'accepted',
      projectRoot: { path: resolve(root), exists: true, kind: 'directory' },
      target: { projectPath: ':app', dsl: 'kts' },
      compatibility: {
        state: 'supported_layout',
        gradleVersion: '9.1.0',
        agpVersion: '9.0.1',
        requiredJdk: 17,
        runtimeJdk: 'not_inspected'
      }
    });
    if (result.state !== 'accepted') {
      throw new Error(result.message);
    }
    expect(result.snapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: join(root, 'performance-benchmark'), exists: false }),
      expect.objectContaining({ path: join(root, '.android-performance', 'config.json'), exists: false })
    ]));
  });

  it('accepts a static direct Groovy root plugin declaration for the same proven tuple', () => {
    const root = createGroovyFixture();

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({
      state: 'accepted',
      target: { projectPath: ':app', dsl: 'groovy' },
      compatibility: { state: 'supported_layout', agpVersion: '9.0.1', gradleVersion: '9.1.0' }
    });
  });

  it.each([
    ['settings files', (root: string) => write(root, 'settings.gradle', "include ':app'\n")],
    ['root build files', (root: string) => write(root, 'build.gradle', "plugins { id 'com.android.application' version '9.0.1' apply false }\n")],
    ['target build files', (root: string) => write(root, 'app/build.gradle', "plugins { id 'com.android.application' }\ndependencies {}\n")]
  ])('rejects duplicate %s instead of choosing a DSL', (_label, addDuplicate) => {
    const root = createKtsFixture();
    addDuplicate(root);

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'AMBIGUOUS_GRADLE_FILES' });
  });

  it('rejects legacy apply-plugin syntax', () => {
    const root = createKtsFixture();
    write(root, 'app/build.gradle.kts', [
      'apply(plugin = "com.android.application")',
      'dependencies { implementation(libs.androidx.activity.compose) }'
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'LEGACY_APPLY_PLUGIN' });
  });

  it('rejects an unsupported AGP tuple without attempting a compatibility guess', () => {
    const root = createGroovyFixture();
    write(root, 'build.gradle', "plugins { id 'com.android.application' version '8.5.0' apply false }\n");

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({
      state: 'accepted',
      compatibility: { state: 'unsupported', agpVersion: '8.5.0' }
    });
  });

  it('rejects a root-app project that has no settings file', () => {
    const root = temporaryDirectory();
    write(root, 'build.gradle.kts', 'plugins { id("com.android.application") }\ndependencies {}\n');

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'ROOT_APP_UNSUPPORTED' });
  });

  it('rejects a settings projectDir mapping that escapes the project root', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', `${ktsSettings()}\nproject(":app").projectDir = file("../outside")\n`);

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'PATH_OUTSIDE_PROJECT_ROOT' });
  });
});
