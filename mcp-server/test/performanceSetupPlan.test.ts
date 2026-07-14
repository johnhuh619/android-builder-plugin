import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  lstatSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  consumePerformanceSetupPlan,
  planPerformanceSetup,
  type PerformanceSetupManualPlan
} from '../src/performance/setupPlan.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-setup-plan-'));
  temporaryDirectories.push(directory);
  return directory;
}

function write(root: string, path: string, contents: string): void {
  const output = join(root, path);
  mkdirSync(join(output, '..'), { recursive: true });
  writeFileSync(output, contents, 'utf8');
}

function fixture(dsl: 'kts' | 'groovy' = 'kts'): string {
  const root = temporaryDirectory();
  const kts = dsl === 'kts';
  write(
    root,
    kts ? 'settings.gradle.kts' : 'settings.gradle',
    kts
      ? [
          'pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }',
          'include(":app")'
        ].join('\n')
      : [
          'pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }',
          "include ':app'"
        ].join('\n')
  );
  write(
    root,
    kts ? 'build.gradle.kts' : 'build.gradle',
    kts
      ? ['plugins {', '  alias(libs.plugins.android.application) apply false', '}'].join('\n')
      : ['plugins {', "  id 'com.android.application' version '9.0.1' apply false", '}'].join('\n')
  );
  if (kts) {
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
  }
  write(
    root,
    'gradle/wrapper/gradle-wrapper.properties',
    'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.1.0-bin.zip\n'
  );
  write(
    root,
    kts ? 'app/build.gradle.kts' : 'app/build.gradle',
    kts
      ? [
          'plugins {',
          '  alias(libs.plugins.android.application)',
          '}',
          '',
          'android { namespace = "com.example.fixture" }',
          '',
          'dependencies {',
          '  implementation(libs.androidx.activity.compose)',
          '}'
        ].join('\n')
      : [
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

function configuration(module = ':app', applicationId = 'com.example.fixture'): unknown {
  return {
    schemaVersion: 1,
    target: { module, variant: 'release', applicationId },
    devicePolicy: {
      requirePhysicalDevice: true,
      minBatteryPercent: 80,
      allowChargingBelowMinimum: true,
      requireUnlocked: true,
      maximumThermalState: 'LIGHT',
      display: { widthPx: 1080, heightPx: 2400 }
    },
    scenarios: [{ id: 'cold-start', kind: 'startup', actions: [{ type: 'launch', mode: 'cold', timeoutMs: 30_000 }] }],
    thresholds: { startupMs: { maxRelativeRegression: 0.1 } },
    baselines: {}
  };
}

function tree(root: string): readonly string[] {
  const entries: string[] = [];
  const visit = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const relativePath = relative(root, path).split(sep).join('/');
      const stats = readFileSync;
      const lstat = lstatSync(path);
      if (lstat.isDirectory()) {
        entries.push(`${relativePath}/directory`);
        visit(path);
      } else if (lstat.isSymbolicLink()) {
        entries.push(`${relativePath}/symlink`);
      } else if (lstat.isFile()) {
        entries.push(`${relativePath}/file/${createHash('sha256').update(stats(path)).digest('hex')}`);
      }
    }
  };
  visit(root);
  return entries;
}

function manualPlan(value: ReturnType<typeof planPerformanceSetup>): PerformanceSetupManualPlan {
  expect(value.status).toBe('manual_required');
  if (value.status !== 'manual_required') {
    throw new Error(value.status === 'blocked' ? value.reason : 'expected a manual-only plan');
  }
  return value.plan;
}

describe('performance setup planning', () => {
  it('returns a complete reviewable, no-write plan for only the supported pristine scaffold tuple', () => {
    const root = fixture();
    const before = tree(root);

    const plan = manualPlan(planPerformanceSetup({ cwd: root, configuration: configuration() }));

    expect(tree(root)).toEqual(before);
    expect(plan).toMatchObject({
      cwd: resolve(root),
      digest: expect.stringMatching(/^[a-f0-9]{64}$/),
      automaticApply: 'unavailable',
      automaticApplyReason: expect.stringMatching(/conditional|existing|overwrite/i),
      compatibility: {
        gradleVersion: '9.1.0',
        agpVersion: '9.0.1',
        requiredJdk: 17,
        macrobenchmarkVersion: '1.5.0-alpha07',
        profileInstallerVersion: '1.4.1'
      }
    });
    expect(plan.paths).toEqual([...plan.paths].sort());
    expect(plan.paths).toEqual(expect.arrayContaining([
      join(root, 'settings.gradle.kts'),
      join(root, 'build.gradle.kts'),
      join(root, 'app', 'build.gradle.kts'),
      join(root, '.android-performance', 'config.json'),
      join(root, 'performance-benchmark', 'build.gradle.kts'),
      join(root, 'performance-benchmark', 'src', 'main', 'AndroidManifest.xml'),
      join(root, 'performance-benchmark', 'src', 'main', 'assets', 'androidbuildmcp-performance-config.json'),
      join(root, 'performance-benchmark', 'src', 'main', 'java', 'androidbuildmcp', 'performance', 'GeneratedMacrobenchmark.java')
    ]));
    expect(plan.changes.filter((change) => change.operation === 'patchFile')).toHaveLength(3);
    for (const change of plan.changes) {
      expect(change.reason.length).toBeGreaterThan(0);
      expect(change.snapshot.path).toBe(change.path);
      if (change.operation === 'patchFile') {
        expect(change.before).toEqual(expect.any(String));
        expect(change.after).toEqual(expect.any(String));
      }
    }
    const benchmarkBuild = plan.changes.find((change) => change.path.endsWith('performance-benchmark/build.gradle.kts'));
    expect(benchmarkBuild).toMatchObject({ operation: 'createFile' });
    if (benchmarkBuild?.operation !== 'createFile') {
      throw new Error('missing benchmark build');
    }
    expect(benchmarkBuild.after).toContain('id("com.android.test")');
    expect(benchmarkBuild.after).toContain('id("androidx.baselineprofile")');
    expect(benchmarkBuild.after).not.toContain('id("com.android.test") version');
    expect(benchmarkBuild.after).not.toContain('id("androidx.baselineprofile") version');
    expect(benchmarkBuild.after).toContain('targetProjectPath = ":app"');
    expect(benchmarkBuild.after).toContain('namespace = "androidbuildmcp.performance"');
    expect(benchmarkBuild.after).toContain('compileSdk {');
    expect(benchmarkBuild.after).toContain('version = release(36) {');
    expect(benchmarkBuild.after).toContain('minorApiLevel = 1');
    expect(plan.changes.find((change) => change.path.endsWith('app/build.gradle.kts'))?.after).toContain(
      'androidx.profileinstaller:profileinstaller:1.4.1'
    );
  });

  it('returns an exact manual-only preview with no confirmation token when setup needs existing-file patches', () => {
    const root = fixture();
    const before = tree(root);

    const result = planPerformanceSetup({ cwd: root, configuration: configuration() });

    expect(result).toMatchObject({ status: 'manual_required', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    if (result.status !== 'manual_required') {
      throw new Error(result.status === 'blocked' ? result.reason : 'expected a manual-only setup preview');
    }
    expect(result.plan.changes.filter((change) => change.operation === 'patchFile')).toHaveLength(3);
    expect(result.plan).toMatchObject({
      automaticApply: 'unavailable',
      automaticApplyReason: expect.stringMatching(/existing|conditional|overwrite/i)
    });
    expect('confirmationToken' in result.plan).toBe(false);
    expect('expiresAt' in result.plan).toBe(false);
    expect(tree(root)).toEqual(before);
  });

  it('renders the matching closed Groovy setup without modifying a catalog or wrapper', () => {
    const root = fixture('groovy');
    const wrapperBefore = readFileSync(join(root, 'gradle/wrapper/gradle-wrapper.properties'), 'utf8');

    const plan = manualPlan(planPerformanceSetup({ cwd: root, configuration: configuration() }));

    expect(plan.paths).toContain(join(root, 'performance-benchmark', 'build.gradle'));
    expect(plan.paths).not.toContain(join(root, 'gradle/libs.versions.toml'));
    const rootBuild = plan.changes.find((change) => change.path === join(root, 'build.gradle'));
    expect(rootBuild?.after).toContain("id 'com.android.test' version '1.5.0-alpha07' apply false");
    expect(rootBuild?.after).toContain("id 'androidx.baselineprofile' version '1.5.0-alpha07' apply false");
    const benchmarkBuild = plan.changes.find((change) => change.path.endsWith('performance-benchmark/build.gradle'));
    expect(benchmarkBuild?.after).toContain("namespace 'androidbuildmcp.performance'");
    expect(benchmarkBuild?.after).toContain('compileSdk {');
    expect(benchmarkBuild?.after).toContain('version = release(36) {');
    expect(benchmarkBuild?.after).toContain('minorApiLevel = 1');
    expect(readFileSync(join(root, 'gradle/wrapper/gradle-wrapper.properties'), 'utf8')).toBe(wrapperBefore);
  });

  it('requires an explicit valid configuration and an exact target match before issuing a token', () => {
    const root = fixture();
    const before = tree(root);

    expect(planPerformanceSetup({ cwd: root }).status).toBe('blocked');
    expect(planPerformanceSetup({ cwd: root, configuration: { invalid: true } }).status).toBe('blocked');
    expect(planPerformanceSetup({ cwd: root, configuration: configuration(':other') }).status).toBe('blocked');
    expect(tree(root)).toEqual(before);
  });

  it('keeps manual review digests deterministic without issuing a pending confirmation token', () => {
    const root = fixture();
    const first = manualPlan(planPerformanceSetup({ cwd: root, configuration: configuration() }, { now: () => 1_000 }));
    const second = manualPlan(planPerformanceSetup({ cwd: root, configuration: configuration() }, { now: () => 1_000 }));
    const changed = manualPlan(
      planPerformanceSetup({ cwd: root, configuration: configuration(':app', 'com.example.changed') }, { now: () => 1_000 })
    );

    expect(first.digest).toBe(second.digest);
    expect(changed.digest).not.toBe(first.digest);
    expect('confirmationToken' in first).toBe(false);
    expect(consumePerformanceSetupPlan({ cwd: root, confirmationToken: first.digest })).toMatchObject({
      status: 'blocked',
      classification: 'PERFORMANCE_CONFIRMATION_EXPIRED'
    });
  });

  it('refuses marker collisions, any pre-existing config, module, or partial chain without writes', () => {
    const markerRoot = fixture();
    write(markerRoot, 'build.gradle.kts', '// androidbuildmcp:performance-setup:v1\nplugins { alias(libs.plugins.android.application) apply false }');
    const configRoot = fixture();
    write(configRoot, '.android-performance/config.json', JSON.stringify(configuration()));
    const moduleRoot = fixture();
    write(moduleRoot, 'performance-benchmark/build.gradle.kts', 'plugins { id("com.android.test") }');
    const partialRoot = fixture();
    write(partialRoot, 'app/build.gradle.kts', [
      'plugins {',
      '  alias(libs.plugins.android.application)',
      '  id("androidx.baselineprofile")',
      '}',
      'dependencies { implementation(libs.androidx.activity.compose) }'
    ].join('\n'));
    const alternateTestPluginRoot = fixture();
    write(alternateTestPluginRoot, 'build.gradle.kts', [
      'plugins {',
      '  alias(libs.plugins.android.application) apply false',
      '  id("com.android.test") version "1.4.0" apply false',
      '}'
    ].join('\n'));
    const alternateBaselinePluginRoot = fixture();
    write(alternateBaselinePluginRoot, 'build.gradle.kts', [
      'plugins {',
      '  alias(libs.plugins.android.application) apply false',
      '  id("androidx.baselineprofile") version "1.4.0" apply false',
      '}'
    ].join('\n'));
    const catalogAliasPluginRoot = fixture();
    write(catalogAliasPluginRoot, 'gradle/libs.versions.toml', [
      '[versions]',
      'agp = "9.0.1"',
      '',
      '[plugins]',
      'android-application = { id = "com.android.application", version.ref = "agp" }',
      'benchmark-helper = { id = "com.android.test", version = "1.4.0" }'
    ].join('\n'));
    write(catalogAliasPluginRoot, 'build.gradle.kts', [
      'plugins {',
      '  alias(libs.plugins.android.application) apply false',
      '  alias(libs.plugins.benchmark.helper) apply false',
      '}'
    ].join('\n'));
    const catalogAliasBaselinePluginRoot = fixture();
    write(catalogAliasBaselinePluginRoot, 'gradle/libs.versions.toml', [
      '[versions]',
      'agp = "9.0.1"',
      '',
      '[plugins]',
      'android-application = { id = "com.android.application", version.ref = "agp" }',
      'profile-helper = { id = "androidx.baselineprofile", version = "1.4.0" }'
    ].join('\n'));
    write(catalogAliasBaselinePluginRoot, 'build.gradle.kts', [
      'plugins {',
      '  alias(libs.plugins.android.application) apply false',
      '  alias(libs.plugins.profile.helper) apply false',
      '}'
    ].join('\n'));

    for (const root of [
      markerRoot,
      configRoot,
      moduleRoot,
      partialRoot,
      alternateTestPluginRoot,
      alternateBaselinePluginRoot,
      catalogAliasPluginRoot,
      catalogAliasBaselinePluginRoot
    ]) {
      const before = tree(root);
      const result = planPerformanceSetup({ cwd: root, configuration: configuration() });
      expect(result).toMatchObject({ status: 'blocked', classification: expect.any(String) });
      expect(tree(root)).toEqual(before);
    }
  });

  it.runIf(process.platform !== 'win32')('rejects a symlinked prospective setup path before issuing a plan', () => {
    const root = fixture();
    const outside = temporaryDirectory();
    symlinkSync(outside, join(root, 'performance-benchmark'));
    const before = tree(root);

    const result = planPerformanceSetup({ cwd: root, configuration: configuration() });

    expect(result.status).toBe('blocked');
    expect(tree(root)).toEqual(before);
  });
});
