import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectPerformanceProject } from '../src/performance/projectInspection.js';
import {
  consumePerformanceSetupPlan,
  planPerformanceSetup,
  type PerformanceSetupManualPlan,
  type PerformanceSetupPlan
} from '../src/performance/setupPlan.js';
import { applyPerformanceSetup } from '../src/performance/setupTransaction.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'android-performance-setup-transaction-'));
  temporaryDirectories.push(directory);
  return directory;
}

function write(root: string, path: string, contents: string): void {
  const output = join(root, path);
  mkdirSync(join(output, '..'), { recursive: true });
  writeFileSync(output, contents, 'utf8');
}

function fixture(): string {
  const root = temporaryDirectory();
  write(root, 'settings.gradle.kts', 'pluginManagement { repositories { google(); mavenCentral(); gradlePluginPortal() } }\ninclude(":app")\n');
  write(root, 'build.gradle.kts', 'plugins {\n  alias(libs.plugins.android.application) apply false\n}\n');
  write(root, 'gradle/libs.versions.toml', '[versions]\nagp = "9.0.1"\n\n[plugins]\nandroid-application = { id = "com.android.application", version.ref = "agp" }\n');
  write(root, 'gradle/wrapper/gradle-wrapper.properties', 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.1.0-bin.zip\n');
  write(root, 'app/build.gradle.kts', [
    'plugins {',
    '  alias(libs.plugins.android.application)',
    '}',
    '',
    'android { namespace = "com.example.fixture" }',
    '',
    'dependencies {',
    '  implementation(libs.androidx.activity.compose)',
    '}'
  ].join('\n'));
  return root;
}

function configuration(): unknown {
  return {
    schemaVersion: 1,
    target: { module: ':app', variant: 'release', applicationId: 'com.example.fixture' },
    devicePolicy: { requirePhysicalDevice: true, minBatteryPercent: 80, allowChargingBelowMinimum: true, requireUnlocked: true, maximumThermalState: 'LIGHT', display: { widthPx: 1080, heightPx: 2400 } },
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
      const stats = lstatSync(path);
      const relativePath = relative(root, path).split(sep).join('/');
      if (stats.isDirectory()) {
        entries.push(`${relativePath}/directory/${stats.mode}`);
        visit(path);
      } else if (stats.isSymbolicLink()) {
        entries.push(`${relativePath}/symlink`);
      } else if (stats.isFile()) {
        entries.push(`${relativePath}/file/${stats.mode}/${createHash('sha256').update(readFileSync(path)).digest('hex')}`);
      }
    }
  };
  visit(root);
  return entries;
}

function manualPreview(root: string): PerformanceSetupManualPlan {
  const planned = planPerformanceSetup({ cwd: root, configuration: configuration() });
  expect(planned.status).toBe('manual_required');
  if (planned.status !== 'manual_required') {
    throw new Error(planned.status === 'blocked' ? planned.reason : 'expected manual-only preview');
  }
  return planned.plan;
}

function applyManualGradlePreviewWithoutConfig(root: string): void {
  const plan = manualPreview(root);
  const configRoot = join(root, '.android-performance');
  for (const change of plan.changes.filter((candidate) => candidate.operation === 'patchFile')) {
    writeFileSync(change.path, change.after, 'utf8');
  }
  for (const change of plan.changes
    .filter((candidate) => candidate.operation === 'createDirectory' && !candidate.path.startsWith(configRoot))
    .sort((left, right) => left.path.split(sep).length - right.path.split(sep).length)) {
    mkdirSync(change.path, { recursive: true });
  }
  for (const change of plan.changes.filter((candidate) => candidate.operation === 'createFile' && !candidate.path.startsWith(configRoot))) {
    writeFileSync(change.path, change.after, 'utf8');
  }
}

function configurationOnlyPlan(root: string): PerformanceSetupPlan {
  applyManualGradlePreviewWithoutConfig(root);
  expect(inspectPerformanceProject({ cwd: root })).toMatchObject({ status: 'needs_setup', setup: { state: 'recognized' }, configuration: { state: 'missing' } });
  const planned = planPerformanceSetup({ cwd: root, configuration: configuration() });
  expect(planned.status).toBe('ready');
  if (planned.status !== 'ready') {
    throw new Error(planned.status === 'blocked' ? planned.reason : 'expected create-only ready plan');
  }
  expect(planned.plan.changes.every((change) => change.operation !== 'patchFile')).toBe(true);
  return planned.plan;
}

describe('performance setup transaction', () => {
  it('returns a manual-only plan without a usable token and never writes the pristine fixture', () => {
    const root = fixture();
    const before = tree(root);
    const planned = planPerformanceSetup({ cwd: root, configuration: configuration() });

    expect(planned).toMatchObject({ status: 'manual_required', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    if (planned.status !== 'manual_required') {
      throw new Error(planned.status === 'blocked' ? planned.reason : 'expected manual-only plan');
    }
    expect('confirmationToken' in planned.plan).toBe(false);
    expect(consumePerformanceSetupPlan({ cwd: root, confirmationToken: planned.plan.digest })).toMatchObject({
      status: 'blocked',
      classification: 'PERFORMANCE_CONFIRMATION_EXPIRED'
    });
    expect(applyPerformanceSetup({ cwd: root, confirmationToken: 'manual-preview-has-no-token' })).toMatchObject({ status: 'blocked' });
    expect(tree(root)).toEqual(before);
  });

  it('uses a normal confirmation only for a recognized manual setup that needs the missing config file', () => {
    const root = fixture();
    const plan = configurationOnlyPlan(root);
    const before = tree(root);

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: plan.confirmationToken });

    expect(result).toMatchObject({ status: 'applied', paths: expect.any(Array) });
    expect(readFileSync(join(root, '.android-performance', 'config.json'), 'utf8')).toContain('"schemaVersion": 1');
    expect(tree(root)).not.toEqual(before);
    expect(inspectPerformanceProject({ cwd: root })).toMatchObject({ status: 'recognized', setup: { state: 'recognized' }, configuration: { state: 'valid' } });
  });

  it('blocks an O_EXCL configuration collision without changing the user-created file', () => {
    const root = fixture();
    const plan = configurationOnlyPlan(root);
    const configPath = join(root, '.android-performance', 'config.json');
    write(root, '.android-performance/config.json', '{"user":"owned"}\n');
    const before = tree(root);

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: plan.confirmationToken });

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    expect(readFileSync(configPath, 'utf8')).toBe('{"user":"owned"}\n');
    expect(tree(root)).toEqual(before);
  });

  it('revalidates an O_EXCL postimage before success and preserves a later user replacement', () => {
    const root = fixture();
    const plan = configurationOnlyPlan(root);
    const configPath = join(root, '.android-performance', 'config.json');
    const replacementPath = join(root, 'user-config-replacement.json');

    const result = applyPerformanceSetup(
      { cwd: root, confirmationToken: plan.confirmationToken },
      {
        afterCreate: (path) => {
          if (path === configPath) {
            writeFileSync(replacementPath, '{"user":"replacement"}\n');
            renameSync(replacementPath, configPath);
          }
        }
      }
    );

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    expect(readFileSync(configPath, 'utf8')).toBe('{"user":"replacement"}\n');
    expect(result.recoveryActions.join('\n')).toContain('Preserved');
  });

  it('blocks a replaced invocation-owned directory before the next create without following it', () => {
    const root = fixture();
    const plan = configurationOnlyPlan(root);
    const configDirectory = join(root, '.android-performance');
    const movedDirectory = join(root, 'moved-config-directory');

    const result = applyPerformanceSetup(
      { cwd: root, confirmationToken: plan.confirmationToken },
      {
        beforeCreate: () => {
          renameSync(configDirectory, movedDirectory);
          mkdirSync(configDirectory);
          writeFileSync(join(configDirectory, 'config.json'), '{"user":"directory replacement"}\n');
        }
      }
    );

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    expect(readFileSync(join(configDirectory, 'config.json'), 'utf8')).toBe('{"user":"directory replacement"}\n');
    expect(lstatSync(movedDirectory).isDirectory()).toBe(true);
    expect(readdirSync(movedDirectory)).toEqual([]);
  });
});
