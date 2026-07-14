import { createHash } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const secureTraversalRace = vi.hoisted(() => ({
  beforeSpawn: undefined as (() => void) | undefined,
  spawnCount: 0
}));

vi.mock('node:child_process', async (importOriginal) => {
  const childProcess = await importOriginal<typeof import('node:child_process')>();

  return {
    ...childProcess,
    spawnSync: (...args: Parameters<typeof childProcess.spawnSync>) => {
      secureTraversalRace.spawnCount += 1;
      const beforeSpawn = secureTraversalRace.beforeSpawn;
      secureTraversalRace.beforeSpawn = undefined;
      beforeSpawn?.();
      return childProcess.spawnSync(...args);
    }
  };
});

import {
  inspectPerformanceBenchmarkBuild,
  inspectPerformanceGradle,
  readPerformancePathText,
  scanStaticGradleBlocks,
  snapshotPerformancePath
} from '../src/project/performanceGradle.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  secureTraversalRace.beforeSpawn = undefined;
  secureTraversalRace.spawnCount = 0;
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

  it('does not parse a plugins block embedded in a Groovy slashy string', () => {
    const result = scanStaticGradleBlocks([
      '/',
      'plugins {',
      '  id("com.android.application")',
      '}',
      '/'
    ].join('\n'));

    expect(result).toEqual(expect.objectContaining({ ok: false, reason: expect.stringMatching(/slash/i) }));
  });

  it('ignores a plugins block inside a nested Kotlin block comment', () => {
    const result = scanStaticGradleBlocks([
      '/* outer comment',
      '  /* nested comment */',
      '  plugins { id("com.android.application") }',
      '*/',
      'dependencies { implementation(libs.androidx.activity.compose) }'
    ].join('\n'));

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(result.blocks.map((block) => block.name)).toEqual(['dependencies']);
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

  it.runIf(process.platform !== 'win32')('rejects an injected parent-directory swap before it can traverse a same-inode external file', () => {
    const root = temporaryDirectory();
    const external = temporaryDirectory();
    const originalDirectory = join(root, 'app');
    const originalFile = join(originalDirectory, 'build.gradle.kts');
    const externalFile = join(external, 'build.gradle.kts');
    write(root, 'app/build.gradle.kts', 'plugins { id("com.android.application") }\n');
    linkSync(originalFile, externalFile);

    secureTraversalRace.beforeSpawn = () => {
      renameSync(originalDirectory, join(root, 'app-before-swap'));
      symlinkSync(external, originalDirectory);
    };

    expect(() => readPerformancePathText(root, originalFile)).toThrow(/symlink|race|secure/i);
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

  it('returns serializable Gradle evidence without exposing source text', () => {
    const root = createKtsFixture();
    write(root, 'build.gradle.kts', [
      '// confidential-gradle-source-sentinel',
      'plugins {',
      '  alias(libs.plugins.android.application) apply false',
      '}'
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(JSON.stringify(result)).not.toContain('confidential-gradle-source-sentinel');
    if (result.state !== 'accepted') {
      throw new Error(result.message);
    }
    expect('source' in result.settings).toBe(false);
    expect('source' in result.rootBuild).toBe(false);
    expect('source' in result.target.build).toBe(false);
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

  it('accepts the generated static KTS settings grammar', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      'pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }',
      'dependencyResolutionManagement {',
      '  repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)',
      '  repositories { google(); mavenCentral() }',
      '}',
      'rootProject.name = "fixture"',
      'include(":app")'
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({
      state: 'accepted',
      target: { projectPath: ':app', directory: { path: join(root, 'app') } }
    });
  });

  it('rejects a Groovy command-form include in Kotlin settings', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', ktsSettings().replace('include(":app")', "include ':app'"));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_INCLUDE_UNSUPPORTED' });
  });

  it('rejects a string token that imitates a comma delimiter in Kotlin settings', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', ktsSettings().replace('include(":app")', 'include(":app" "," ":other")'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_INCLUDE_UNSUPPORTED' });
  });

  it('rejects a string token that imitates an include closing parenthesis', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', ktsSettings().replace('include(":app")', 'include(":app" ")" ;'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_INCLUDE_UNSUPPORTED' });
  });

  it('rejects a string token that imitates a plugin repository statement separator', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      'pluginManagement { repositories { google() ";" mavenCentral() } }',
      'include(":app")'
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'PLUGIN_REPOSITORY_UNSUPPORTED' });
  });

  it('rejects a Groovy single-quoted root name in Kotlin settings', () => {
    const root = createKtsFixture();
    write(
      root,
      'settings.gradle.kts',
      ktsSettings().replace('include(":app")', "rootProject.name = 'fixture'\ninclude(\":app\")")
    );

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_GRAMMAR_UNSUPPORTED' });
  });

  it('rejects a regular Kotlin string literal with a raw newline', () => {
    const root = createKtsFixture();
    write(
      root,
      'settings.gradle.kts',
      ktsSettings().replace('include(":app")', [
        'rootProject.name = "fi',
        'xture"',
        'include(":app")'
      ].join('\n'))
    );

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_GRAMMAR_UNSUPPORTED' });
  });

  it('rejects a Groovy single-quoted projectDir mapping in Kotlin settings', () => {
    const root = createKtsFixture();
    write(
      root,
      'settings.gradle.kts',
      [ktsSettings(), "project(':app').projectDir = file('alternate')"].join('\n')
    );
    write(root, 'alternate/build.gradle.kts', appKts());

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_PROJECT_DIR_UNSUPPORTED' });
  });

  it('rejects a direct projectDir mapping for a module that was not included', () => {
    const root = createKtsFixture();
    write(
      root,
      'settings.gradle.kts',
      [ktsSettings(), 'project(":unlisted").projectDir = file("alternate")'].join('\n')
    );

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_PROJECT_DIR_UNSUPPORTED' });
  });

  it('rejects a nested included module path whose implicit parent is not inspected', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', ktsSettings().replace('include(":app")', 'include(":app:child")'));
    write(root, 'app/child/build.gradle.kts', appKts());

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_INCLUDE_UNSUPPORTED' });
  });

  it.each([
    [
      'a reflection-based projectDir mutation',
      "def descriptor=findProject(':app'); descriptor.class.getMethod('setProjectDir', File).invoke(descriptor,file('alternate'))"
    ],
    [
      'a findProject buildFileName mutation',
      "findProject(':app').buildFileName = 'alternate.gradle'"
    ]
  ])('rejects %s instead of inspecting the default app build', (_label, mutation) => {
    const root = createGroovyFixture();
    write(root, 'settings.gradle', [
      'pluginManagement {',
      '  repositories {',
      '    google()',
      '    mavenCentral()',
      '    gradlePluginPortal()',
      '  }',
      '}',
      "include ':app'",
      mutation
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_GRAMMAR_UNSUPPORTED' });
  });

  it('rejects a dynamic Groovy projectDir member rather than defaulting the target directory', () => {
    const root = createGroovyFixture();
    write(root, 'settings.gradle', [
      'pluginManagement {',
      '  repositories {',
      '    google()',
      '    mavenCentral()',
      '    gradlePluginPortal()',
      '  }',
      '}',
      "include ':app'",
      "project(':app').\"project${'Dir'}\" = file('alternate')"
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_PROJECT_DIR_UNSUPPORTED' });
  });

  it('rejects a dynamic top-level settings property instead of ignoring it', () => {
    const root = createGroovyFixture();
    write(root, 'settings.gradle', [
      'pluginManagement {',
      '  repositories {',
      '    google()',
      '    mavenCentral()',
      '    gradlePluginPortal()',
      '  }',
      '}',
      "include ':app'",
      "rootProject.\"project${'Dir'}\" = file('alternate')"
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_GRAMMAR_UNSUPPORTED' });
  });

  it('accepts a direct literal Groovy projectDir mapping', () => {
    const root = createGroovyFixture();
    write(root, 'settings.gradle', [
      'pluginManagement {',
      '  repositories {',
      '    google()',
      '    mavenCentral()',
      '    gradlePluginPortal()',
      '  }',
      '}',
      "include ':app'",
      "project(':app').projectDir = file('alternate')"
    ].join('\n'));
    write(root, 'alternate/build.gradle', [
      'plugins {',
      "  id 'com.android.application'",
      '}',
      '',
      "android { namespace 'com.example.alternate' }",
      '',
      'dependencies {',
      "  implementation 'androidx.core:core-ktx:1.16.0'",
      '}'
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({
      state: 'accepted',
      target: { directory: { path: join(root, 'alternate') } }
    });
  });

  it.each([
    ['a catalog alias', 'alias(libs.plugins.android.application) apply false'],
    ['a direct plugin id', 'id("com.android.application") apply false']
  ])('does not select a target with %s', (_label, declaration) => {
    const root = createKtsFixture();
    write(root, 'app/build.gradle.kts', [
      'plugins {',
      '  ' + declaration,
      '}',
      'dependencies {}'
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'AMBIGUOUS_TARGET_MODULE' });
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

  it.each([
    ['a receiver-qualified include', `${ktsSettings().replace('include(":app")', 'helper.include(":app")')}`],
    ['a nested include', `${ktsSettings().replace('include(":app")', 'if (true) { include(":app") }')}`]
  ])('rejects %s instead of treating it as a static settings inclusion', (_label, settings) => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', settings);

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_GRAMMAR_UNSUPPORTED' });
  });

  it('rejects excessive static includes before fanning out module path reads', () => {
    const root = createKtsFixture();
    const extraModules = Array.from({ length: 32 }, (_value, index) => `":module-${index}"`);
    write(root, 'settings.gradle.kts', [
      'pluginManagement {',
      '  repositories { google(); mavenCentral(); gradlePluginPortal() }',
      '}',
      `include(":app", ${extraModules.join(', ')})`
    ].join('\n'));
    const beforeInspection = secureTraversalRace.spawnCount;

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'INSPECTION_LIMIT_EXCEEDED' });
    expect(secureTraversalRace.spawnCount - beforeInspection).toBeLessThanOrEqual(4);
  });

  it('rejects a projectDir mapping with a literal prefix followed by a dynamic expression', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', `${ktsSettings()}\nproject(":app").projectDir = file("app").resolve("../outside")\n`);

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_PROJECT_DIR_UNSUPPORTED' });
  });

  it('rejects an indirect projectDir assignment instead of defaulting to the module path', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      ktsSettings(),
      'val appProject = project(":app")',
      'appProject.projectDir = file("app")'
    ].join('\n'));

    const result = inspectPerformanceGradle({ cwd: root });

    expect(result).toMatchObject({ state: 'rejected', code: 'SETTINGS_GRAMMAR_UNSUPPORTED' });
  });

  it('recognizes only the closed generated AGP 9 benchmark android blocks', () => {
    const ktsRoot = temporaryDirectory();
    const groovyRoot = temporaryDirectory();
    const ktsDirectory = join(ktsRoot, 'performance-benchmark');
    const groovyDirectory = join(groovyRoot, 'performance-benchmark');
    const ktsBuild = [
      'plugins {',
      '  id("com.android.test")',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android {',
      '  namespace = "androidbuildmcp.performance"',
      '  compileSdk {',
      '    version = release(36) {',
      '      minorApiLevel = 1',
      '    }',
      '  }',
      '  targetProjectPath = ":app"',
      '}',
      '',
      'dependencies {',
      '  implementation("androidx.benchmark:benchmark-macro-junit4:1.5.0-alpha07")',
      '}'
    ].join('\n');
    const groovyBuild = [
      'plugins {',
      "  id 'com.android.test'",
      "  id 'androidx.baselineprofile'",
      '}',
      '',
      'android {',
      "  namespace 'androidbuildmcp.performance'",
      '  compileSdk {',
      '    version = release(36) {',
      '      minorApiLevel = 1',
      '    }',
      '  }',
      "  targetProjectPath ':app'",
      '}',
      '',
      'dependencies {',
      "  implementation 'androidx.benchmark:benchmark-macro-junit4:1.5.0-alpha07'",
      '}'
    ].join('\n');
    write(ktsRoot, 'performance-benchmark/build.gradle.kts', ktsBuild);
    write(groovyRoot, 'performance-benchmark/build.gradle', groovyBuild);

    expect(inspectPerformanceBenchmarkBuild(ktsRoot, ktsDirectory)).toMatchObject({ targetProjectPath: ':app' });
    expect(inspectPerformanceBenchmarkBuild(groovyRoot, groovyDirectory)).toMatchObject({ targetProjectPath: ':app' });

    const invalidKtsBuilds = [
      ktsBuild.replace('androidbuildmcp.performance', 'com.example.wrong'),
      ktsBuild.replace('  namespace = "androidbuildmcp.performance"\n', ''),
      ktsBuild.replace('  namespace = "androidbuildmcp.performance"', "  namespace 'androidbuildmcp.performance'"),
      ktsBuild.replace('minorApiLevel = 1', 'minorApiLevel = 2'),
      ktsBuild.replace('  compileSdk {\n    version = release(36) {\n      minorApiLevel = 1\n    }\n  }\n', ''),
      ktsBuild.replace('  targetProjectPath = ":app"', '  minSdk = 23\n  targetProjectPath = ":app"'),
      ktsBuild.replace('  targetProjectPath = ":app"', "  targetProjectPath ':app'"),
      ktsBuild.replace('  targetProjectPath = ":app"', '  targetProjectPath = targetModule'),
      ktsBuild.replace('release(36)', 'release(compileSdkRelease)')
    ];
    for (const invalid of invalidKtsBuilds) {
      write(ktsRoot, 'performance-benchmark/build.gradle.kts', invalid);
      expect(inspectPerformanceBenchmarkBuild(ktsRoot, ktsDirectory)).toMatchObject({ targetProjectPath: null });
    }

    const invalidGroovyBuilds = [
      groovyBuild.replace("  namespace 'androidbuildmcp.performance'", '  namespace = "androidbuildmcp.performance"'),
      groovyBuild.replace("  targetProjectPath ':app'", '  targetProjectPath = ":app"')
    ];
    for (const invalid of invalidGroovyBuilds) {
      write(groovyRoot, 'performance-benchmark/build.gradle', invalid);
      expect(inspectPerformanceBenchmarkBuild(groovyRoot, groovyDirectory)).toMatchObject({ targetProjectPath: null });
    }
  });
});
