import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectPerformanceProject } from '../src/performance/projectInspection.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-inspection-'));
  temporaryDirectories.push(directory);
  return directory;
}

function write(root: string, path: string, contents: string): void {
  const output = join(root, path);
  mkdirSync(join(output, '..'), { recursive: true });
  writeFileSync(output, contents, 'utf8');
}

function performanceConfig(targetModule = ':app', applicationId = 'com.example.performance'): string {
  return JSON.stringify({
    schemaVersion: 1,
    target: {
      module: targetModule,
      variant: 'release',
      applicationId
    },
    devicePolicy: {
      requirePhysicalDevice: true,
      minBatteryPercent: 80,
      allowChargingBelowMinimum: true,
      requireUnlocked: true,
      maximumThermalState: 'LIGHT',
      display: { widthPx: 1080, heightPx: 2400 }
    },
    scenarios: [
      {
        id: 'cold-start',
        kind: 'startup',
        actions: [{ type: 'launch', mode: 'cold', timeoutMs: 30_000 }]
      }
    ],
    thresholds: { startupMs: { maxRelativeRegression: 0.1 } },
    baselines: {}
  });
}

function createKtsFixture(): string {
  const root = temporaryDirectory();
  write(
    root,
    'settings.gradle.kts',
    [
      'pluginManagement {',
      '  repositories {',
      '    google()',
      '    mavenCentral()',
      '    gradlePluginPortal()',
      '  }',
      '}',
      'include(":app")'
    ].join('\n')
  );
  write(
    root,
    'build.gradle.kts',
    ['plugins {', '  alias(libs.plugins.android.application) apply false', '}'].join('\n')
  );
  write(
    root,
    'gradle/libs.versions.toml',
    [
      '[versions]',
      'agp = "9.0.1"',
      '',
      '[plugins]',
      'android-application = { id = "com.android.application", version.ref = "agp" }'
    ].join('\n')
  );
  write(
    root,
    'gradle/wrapper/gradle-wrapper.properties',
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.1.0-bin.zip\n'
  );
  write(
    root,
    'app/build.gradle.kts',
    [
      'plugins {',
      '  alias(libs.plugins.android.application)',
      '}',
      '',
      'android { namespace = "com.example.performance" }',
      '',
      'dependencies {',
      '  implementation(libs.androidx.activity.compose)',
      '}'
    ].join('\n')
  );
  return root;
}

function addCompleteSetup(root: string, marker = true): void {
  write(
    root,
    'settings.gradle.kts',
    [
      'pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }',
      'include(":app")',
      'include(":performance-benchmark")'
    ].join('\n')
  );
  write(
    root,
    'build.gradle.kts',
    [
      'plugins {',
      '  alias(libs.plugins.android.application) apply false',
      '  id("com.android.test") version "1.5.0-alpha07" apply false',
      '  id("androidx.baselineprofile") version "1.5.0-alpha07" apply false',
      '}'
    ].join('\n')
  );
  write(
    root,
    'app/build.gradle.kts',
    [
      'plugins {',
      '  alias(libs.plugins.android.application)',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android { namespace = "com.example.performance" }',
      '',
      'dependencies {',
      '  implementation(libs.androidx.activity.compose)',
      '  baselineProfile(project(":performance-benchmark"))',
      '}'
    ].join('\n')
  );
  write(
    root,
    'performance-benchmark/build.gradle.kts',
    [
      ...(marker ? ['// androidbuildmcp:performance-setup:v1'] : []),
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
      '  implementation("androidx.test:runner:1.6.2")',
      '}'
    ].join('\n')
  );
  write(root, '.android-performance/config.json', performanceConfig());
}

function tree(root: string): readonly string[] {
  const entries: string[] = [];
  const visit = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const stats = lstatSync(path);
      const relativePath = relative(root, path).split(sep).join('/');
      if (stats.isDirectory()) {
        entries.push(`${relativePath}/directory/${stats.mode}`);
        visit(path);
      } else if (stats.isSymbolicLink()) {
        entries.push(`${relativePath}/symlink/${readlinkSync(path)}`);
      } else if (stats.isFile()) {
        entries.push(
          `${relativePath}/file/${stats.mode}/${stats.size}/${createHash('sha256').update(readFileSync(path)).digest('hex')}`
        );
      } else {
        entries.push(`${relativePath}/other/${stats.mode}`);
      }
    }
  };
  visit(root);
  return entries;
}

describe('read-only performance project inspection', () => {
  it('reports the exact scaffold compatibility row as needs_setup without creating files', () => {
    const root = createKtsFixture();
    const before = tree(root);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({
      status: 'needs_setup',
      projectRoot: resolve(root),
      configuration: { state: 'missing', path: join(root, '.android-performance', 'config.json') },
      setup: { state: 'absent' },
      gradle: {
        state: 'accepted',
        compatibility: {
          state: 'supported_layout',
          gradleVersion: '9.1.0',
          agpVersion: '9.0.1',
          requiredJdk: 17,
          runtimeJdk: 'not_inspected',
          macrobenchmarkVersion: '1.5.0-alpha07',
          profileInstallerVersion: '1.4.1'
        }
      }
    });
    expect(tree(root)).toEqual(before);
  });

  it('recognizes a complete marker-owned benchmark chain only when every literal link agrees', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({
      status: 'recognized',
      configuration: { state: 'valid', path: join(root, '.android-performance', 'config.json') },
      setup: {
        state: 'recognized',
        ownership: 'plugin_owned',
        benchmarkModule: ':performance-benchmark',
        targetModule: ':app'
      }
    });
  });

  it('recognizes a complete external benchmark chain but never claims ownership of it', () => {
    const root = createKtsFixture();
    addCompleteSetup(root, false);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({
      status: 'recognized',
      setup: { state: 'recognized', ownership: 'recognized_external' }
    });
  });

  it.each([
    [
      'a Groovy command-form plugin declaration',
      (source: string) => source.replace('  id("com.android.test")', "  id 'com.android.test'")
    ],
    [
      'a Groovy command-form dependency declaration',
      (source: string) => source.replace('  implementation("androidx.test:runner:1.6.2")', "  implementation 'androidx.test:runner:1.6.2'")
    ]
  ])('does not recognize a KTS benchmark build containing %s', (_label, mutate) => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    const benchmarkPath = 'performance-benchmark/build.gradle.kts';
    const source = readFileSync(join(root, benchmarkPath), 'utf8');
    write(root, benchmarkPath, mutate(source));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.status).toBe('unsupported');
    expect(result.nextActions.join(' ')).toMatch(/manual/i);
  });

  it.each([
    [
      'a block comment',
      [
        '/*',
        '// androidbuildmcp:performance-setup:v1',
        '*/'
      ].join('\n')
    ],
    [
      'a multiline string',
      [
        'val note = """',
        '// androidbuildmcp:performance-setup:v1',
        '"""'
      ].join('\n')
    ]
  ])('returns an unsupported/manual result for an ownership marker hidden in %s', (_label, hiddenMarker) => {
    const root = createKtsFixture();
    addCompleteSetup(root, false);
    write(root, 'performance-benchmark/build.gradle.kts', [
      'plugins {',
      '  id("com.android.test")',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      hiddenMarker,
      '',
      'android {',
      '  targetProjectPath = ":app"',
      '}',
      '',
      'dependencies {',
      '  implementation("androidx.test:runner:1.6.2")',
      '}'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.status).toBe('unsupported');
    expect(result.nextActions.join(' ')).toMatch(/manual/i);
  });

  it('returns a safe configuration projection without serializing the full parsed config', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    write(root, '.android-performance/config.json', performanceConfig(':app', 'com.example.private-config-only'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.configuration).toMatchObject({ state: 'valid' });
    expect('config' in result.configuration).toBe(false);
    expect(JSON.stringify(result)).not.toContain('com.example.private-config-only');
  });

  it('surfaces the immutable benchmark build snapshot used for ownership and completeness checks', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.setup).toMatchObject({
      benchmarkBuildSnapshot: {
        exists: true,
        kind: 'file',
        path: join(root, 'performance-benchmark', 'build.gradle.kts'),
        sha256: expect.any(String)
      }
    });
  });

  it('treats a computed targetProjectPath as a partial chain rather than a recognized literal setup', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    write(root, 'performance-benchmark/build.gradle.kts', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins {',
      '  id("com.android.test")',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android {',
      '  targetProjectPath = ":app" + suffix',
      '}',
      '',
      'dependencies { implementation("androidx.test:runner:1.6.2") }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'partial' } });
  });

  it('does not accept a targetProjectPath hidden in a nested Android block', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    write(root, 'performance-benchmark/build.gradle.kts', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins {',
      '  id("com.android.test")',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android {',
      '  defaultConfig {',
      '    targetProjectPath = ":app"',
      '  }',
      '}',
      '',
      'dependencies { implementation("androidx.test:runner:1.6.2") }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'partial' } });
  });

  it.each([
    ['a Kotlin local declaration', '  val targetProjectPath = ":app"'],
    ['a receiver-qualified property', '  other.targetProjectPath = ":app"']
  ])('does not accept targetProjectPath from %s', (_label, targetProjectPath) => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    write(root, 'performance-benchmark/build.gradle.kts', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins {',
      '  id("com.android.test")',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android {',
      targetProjectPath,
      '}',
      '',
      'dependencies { implementation("androidx.test:runner:1.6.2") }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'partial' } });
  });

  it('rejects an otherwise-valid targetProjectPath when a qualified duplicate is also present', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    write(root, 'performance-benchmark/build.gradle.kts', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins {',
      '  id("com.android.test")',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android {',
      '  targetProjectPath = ":app"',
      '  other.targetProjectPath = ":app"',
      '}',
      '',
      'dependencies { implementation("androidx.test:runner:1.6.2") }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'partial' } });
  });

  it.each([
    ['a receiver assignment', 'android.targetProjectPath = ":other"'],
    ['an indexed property assignment', 'android["targetProjectPath"] = ":other"'],
    ['a generated setter call', 'android.setTargetProjectPath(":other")'],
    ['a generated getter call', 'val observed = android.getTargetProjectPath()'],
    ['a dynamic Groovy member assignment', 'android."target${\'ProjectPath\'}" = ":other"']
  ])('does not recognize a targetProjectPath with %s outside the canonical android block', (_label, extraReference) => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    write(root, 'performance-benchmark/build.gradle.kts', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins {',
      '  id("com.android.test")',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android {',
      '  targetProjectPath = ":app"',
      '}',
      '',
      extraReference,
      '',
      'dependencies { implementation("androidx.test:runner:1.6.2") }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'partial' } });
  });

  it('fails closed on a Groovy nested block-comment opener that would expose a dynamic target override', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    rmSync(join(root, 'performance-benchmark', 'build.gradle.kts'));
    write(root, 'performance-benchmark/build.gradle', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins {',
      "  id 'com.android.test'",
      "  id 'androidx.baselineprofile'",
      '}',
      '',
      'android {',
      "  targetProjectPath = ':app'",
      '}',
      '',
      'dependencies {',
      "  implementation 'androidx.test:runner:1.6.2'",
      '}',
      '',
      '/* outer /* inner */',
      'android."target${"ProjectPath"}" = \':other\' // */'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.status).toBe('unsupported');
    expect(result.nextActions.join(' ')).toMatch(/manual/i);
  });

  it('treats a malformed partial benchmark chain as an ownership conflict', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      'pluginManagement { repositories { google(); mavenCentral() } }',
      'include(":app")',
      'include(":performance-benchmark")'
    ].join('\n'));
    write(root, 'performance-benchmark/build.gradle.kts', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins { id("com.android.test") }',
      'dependencies { implementation("androidx.test:runner:1.6.2") }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'partial' } });
    if (result.setup.state !== 'partial') {
      throw new Error('expected partial setup');
    }
    expect(result.setup.signals).toEqual(expect.arrayContaining(['settings include', 'com.android.test']));
  });

  it('returns unsupported/manual when the benchmark build has an unsupported static declaration', () => {
    const root = createKtsFixture();
    addCompleteSetup(root);
    write(root, 'performance-benchmark/build.gradle.kts', [
      '// androidbuildmcp:performance-setup:v1',
      'plugins {',
      '  id(pluginId)',
      '}',
      '',
      'android {',
      '  targetProjectPath = ":app"',
      '}',
      '',
      'dependencies { implementation("androidx.test:runner:1.6.2") }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.status).toBe('unsupported');
    expect(result.nextActions.join(' ')).toMatch(/manual/i);
  });

  it.runIf(process.platform !== 'win32')('returns unsupported/manual when the benchmark build path is a symlink', () => {
    const root = createKtsFixture();
    const external = temporaryDirectory();
    addCompleteSetup(root);
    write(external, 'build.gradle.kts', 'plugins { id("com.android.test") }\ndependencies {}\n');
    rmSync(join(root, 'performance-benchmark', 'build.gradle.kts'));
    symlinkSync(join(external, 'build.gradle.kts'), join(root, 'performance-benchmark', 'build.gradle.kts'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.status).toBe('unsupported');
    expect(result.nextActions.join(' ')).toMatch(/manual/i);
  });

  it('treats root or target benchmark signals without a benchmark module as a partial ownership conflict', () => {
    const root = createKtsFixture();
    write(root, 'app/build.gradle.kts', [
      'plugins {',
      '  alias(libs.plugins.android.application)',
      '  id("androidx.baselineprofile")',
      '}',
      '',
      'android { namespace = "com.example.performance" }',
      '',
      'dependencies {',
      '  baselineProfile(project(":performance-benchmark"))',
      '}'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'partial' } });
    if (result.setup.state !== 'partial') {
      throw new Error('expected partial setup');
    }
    expect(result.setup.signals).toEqual(expect.arrayContaining([
      'target Baseline Profile plugin',
      'baselineProfile project dependency'
    ]));
  });

  it('treats a pre-existing user-owned performance module as a conflict rather than setup input', () => {
    const root = createKtsFixture();
    write(root, 'performance-benchmark/build.gradle.kts', 'plugins { id("java-library") }\ndependencies {}\n');

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'ownership_conflict', setup: { state: 'user_owned' } });
  });

  it.each([
    ['legacy apply plugin', (root: string) => write(root, 'app/build.gradle.kts', 'apply(plugin = "com.android.application")\ndependencies {}\n')],
    ['computed plugins', (root: string) => write(root, 'app/build.gradle.kts', 'plugins { id(pluginId) }\ndependencies {}\n')],
    ['both settings DSL files', (root: string) => write(root, 'settings.gradle', "include ':app'\n")],
    ['both root build DSL files', (root: string) => write(root, 'build.gradle', "plugins { id 'com.android.application' version '9.0.1' apply false }\n")],
    ['both target build DSL files', (root: string) => write(root, 'app/build.gradle', "plugins { id 'com.android.application' }\ndependencies {}\n")]
  ])('returns an unsupported manual route for %s', (_label, mutate) => {
    const root = createKtsFixture();
    mutate(root);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result.status).toBe('unsupported');
    expect(result.nextActions.join(' ')).toMatch(/manual/i);
  });

  it('returns unsupported/manual for an unproven AGP tuple instead of guessing dependencies', () => {
    const root = createKtsFixture();
    write(root, 'gradle/libs.versions.toml', [
      '[versions]',
      'agp = "8.5.0"',
      '',
      '[plugins]',
      'android-application = { id = "com.android.application", version.ref = "agp" }'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({
      status: 'unsupported',
      gradle: { state: 'accepted', compatibility: { state: 'unsupported', agpVersion: '8.5.0' } }
    });
    expect(result.nextActions.join(' ')).toMatch(/manual/i);
  });

  it('rejects a root Android app project without settings rather than treating it as a module', () => {
    const root = temporaryDirectory();
    write(root, 'build.gradle.kts', 'plugins { id("com.android.application") }\ndependencies {}\n');

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', gradle: { state: 'rejected', code: 'ROOT_APP_UNSUPPORTED' } });
  });

  it('does not expose an unnormalized Gradle literal in rejected inspection results', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      'pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }',
      'include(":private-gradle-literal/escape")'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', gradle: { state: 'rejected' } });
    expect(JSON.stringify(result)).not.toContain('private-gradle-literal');
  });

  it('rejects a configured target whose static projectDir mapping escapes the root', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      'pluginManagement { repositories { google(); mavenCentral() } }',
      'include(":app")',
      'project(":app").projectDir = file("../outside")'
    ].join('\n'));
    write(root, '.android-performance/config.json', performanceConfig(':app'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({
      status: 'unsupported',
      gradle: { state: 'rejected', code: 'PATH_OUTSIDE_PROJECT_ROOT' }
    });
  });

  it('rejects a dynamic projectDir mapping instead of falling back to the default module directory', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      'pluginManagement { repositories { google(); mavenCentral() } }',
      'include(":app")',
      'project(":app").projectDir = file(moduleDirectory)'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', gradle: { state: 'rejected', code: 'SETTINGS_PROJECT_DIR_UNSUPPORTED' } });
  });

  it('rejects a dynamic project reference in a projectDir mapping', () => {
    const root = createKtsFixture();
    write(root, 'settings.gradle.kts', [
      'pluginManagement { repositories { google(); mavenCentral() } }',
      'include(":app")',
      'project(modulePath).projectDir = file("modules/app")'
    ].join('\n'));

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', gradle: { state: 'rejected', code: 'SETTINGS_PROJECT_DIR_UNSUPPORTED' } });
  });

  it.runIf(process.platform !== 'win32')('rejects symlinked project content without mutating the project', () => {
    const root = createKtsFixture();
    const external = temporaryDirectory();
    write(external, 'build.gradle.kts', 'plugins { id("com.android.application") }\ndependencies {}\n');
    rmSync(join(root, 'app', 'build.gradle.kts'));
    symlinkSync(join(external, 'build.gradle.kts'), join(root, 'app', 'build.gradle.kts'));
    const before = tree(root);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', gradle: { state: 'rejected', code: 'SYMLINK_REJECTED' } });
    expect(tree(root)).toEqual(before);
  });

  it.runIf(process.platform !== 'win32')('rejects a symlinked project root before inspecting its contents', () => {
    const root = createKtsFixture();
    const holder = temporaryDirectory();
    const linkedRoot = join(holder, 'linked-project');
    symlinkSync(root, linkedRoot);

    const result = inspectPerformanceProject({ cwd: linkedRoot });

    expect(result).toMatchObject({ status: 'unsupported', gradle: { state: 'rejected', code: 'SYMLINK_REJECTED' } });
  });

  it.runIf(process.platform !== 'win32')('rejects a symlinked performance configuration without reading its target', () => {
    const root = createKtsFixture();
    const external = temporaryDirectory();
    write(external, 'config.json', performanceConfig());
    mkdirSync(join(root, '.android-performance'));
    symlinkSync(join(external, 'config.json'), join(root, '.android-performance', 'config.json'));
    const before = tree(root);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', configuration: { state: 'invalid' } });
    if (result.configuration.state !== 'invalid') {
      throw new Error('expected invalid configuration');
    }
    expect(result.configuration.message).toMatch(/symlink/i);
    expect(tree(root)).toEqual(before);
  });

  it('reports an invalid performance config without changing it or treating it as setup input', () => {
    const root = createKtsFixture();
    write(root, '.android-performance/config.json', '{"schemaVersion": 2}');
    const before = tree(root);

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', configuration: { state: 'invalid' } });
    expect(tree(root)).toEqual(before);
  });

  it('does not serialize malformed configuration text through parser error messages', () => {
    const root = createKtsFixture();
    write(root, '.android-performance/config.json', 'private-invalid-config-sentinel');

    const result = inspectPerformanceProject({ cwd: root });

    expect(result).toMatchObject({ status: 'unsupported', configuration: { state: 'invalid' } });
    expect(JSON.stringify(result)).not.toContain('private-in');
  });
});
