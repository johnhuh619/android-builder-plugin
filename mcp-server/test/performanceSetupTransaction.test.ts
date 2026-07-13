import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectPerformanceProject } from '../src/performance/projectInspection.js';
import { planPerformanceSetup } from '../src/performance/setupPlan.js';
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

function tokenFor(root: string, now?: () => number): string {
  const result = planPerformanceSetup({ cwd: root, configuration: configuration() }, now === undefined ? undefined : { now, tokenTtlMs: 10 });
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') {
    throw new Error(result.reason);
  }
  return result.plan.confirmationToken;
}

describe('performance setup transaction', () => {
  it('requires the exact issued confirmation token and performs no write without it', () => {
    const root = fixture();
    const token = tokenFor(root);
    const before = tree(root);

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: `${token}wrong` });

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_CONFIRMATION_EXPIRED' });
    expect(tree(root)).toEqual(before);
  });

  it('applies only the planned setup paths and leaves a strict recognized benchmark chain', () => {
    const root = fixture();
    const before = tree(root);
    const token = tokenFor(root);

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: token });

    expect(result).toMatchObject({ status: 'applied', paths: expect.any(Array) });
    if (result.status !== 'applied') {
      throw new Error(result.reason);
    }
    expect(result.paths).toEqual([...result.paths].sort());
    expect(tree(root)).not.toEqual(before);
    expect(readFileSync(join(root, 'gradle/libs.versions.toml'), 'utf8')).not.toContain('baselineprofile');
    expect(readFileSync(join(root, 'gradle/wrapper/gradle-wrapper.properties'), 'utf8')).toContain('gradle-9.1.0');
    expect(readFileSync(join(root, 'app/build.gradle.kts'), 'utf8')).toContain('androidx.profileinstaller:profileinstaller:1.4.1');
    expect(readFileSync(join(root, 'performance-benchmark/build.gradle.kts'), 'utf8')).toContain('targetProjectPath = ":app"');
    expect(inspectPerformanceProject({ cwd: root })).toMatchObject({ status: 'recognized', setup: { ownership: 'plugin_owned' } });
    expect(applyPerformanceSetup({ cwd: root, confirmationToken: token })).toMatchObject({ status: 'blocked' });
  });

  it('consumes an expired token without touching the project', () => {
    const root = fixture();
    let now = 1_000;
    const token = tokenFor(root, () => now);
    const before = tree(root);
    now += 11;

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: token }, { now: () => now });

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_CONFIRMATION_EXPIRED' });
    expect(tree(root)).toEqual(before);
  });

  it('binds the token to its canonical CWD and consumes a mismatched confirmation without writes', () => {
    const root = fixture();
    const other = fixture();
    const token = tokenFor(root);
    const beforeRoot = tree(root);
    const beforeOther = tree(other);

    const result = applyPerformanceSetup({ cwd: other, confirmationToken: token });

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    expect(tree(root)).toEqual(beforeRoot);
    expect(tree(other)).toEqual(beforeOther);
    expect(applyPerformanceSetup({ cwd: root, confirmationToken: token })).toMatchObject({ status: 'blocked' });
  });

  it('detects a stale source snapshot before the first write and preserves every source byte', () => {
    const root = fixture();
    const token = tokenFor(root);
    writeFileSync(join(root, 'app/build.gradle.kts'), `${readFileSync(join(root, 'app/build.gradle.kts'), 'utf8')}\n// concurrent edit\n`);
    const before = tree(root);

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: token });

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    expect(tree(root)).toEqual(before);
  });

  it('blocks a post-plan configuration collision before any source mutation', () => {
    const root = fixture();
    const token = tokenFor(root);
    write(root, '.android-performance/config.json', '{"user":"owned"}\n');
    const before = tree(root);

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: token });

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    expect(tree(root)).toEqual(before);
    expect(readFileSync(join(root, 'app/build.gradle.kts'), 'utf8')).not.toContain('androidx.baselineprofile');
  });

  it.runIf(process.platform !== 'win32')('rejects a target-file symlink substitution without following or changing its target', () => {
    const root = fixture();
    const outside = temporaryDirectory();
    const token = tokenFor(root);
    const targetBuild = join(root, 'app', 'build.gradle.kts');
    const moved = join(root, 'app', 'moved.gradle.kts');
    const external = join(outside, 'external.gradle.kts');
    writeFileSync(external, 'external untouched');
    renameSync(targetBuild, moved);
    symlinkSync(external, targetBuild);
    const before = tree(root);

    const result = applyPerformanceSetup({ cwd: root, confirmationToken: token });

    expect(result).toMatchObject({ status: 'blocked' });
    expect(readFileSync(external, 'utf8')).toBe('external untouched');
    expect(tree(root)).toEqual(before);
  });

  it('rolls back only its own unchanged postimages after a later promotion failure', () => {
    const root = fixture();
    const token = tokenFor(root);
    const before = tree(root);

    const result = applyPerformanceSetup(
      { cwd: root, confirmationToken: token },
      {
        beforePromotion: (path) => {
          if (path.endsWith('settings.gradle.kts')) {
            throw new Error('injected promotion failure');
          }
        }
      }
    );

    expect(result).toMatchObject({ status: 'failed' });
    expect(tree(root)).toEqual(before);
  });

  it('preserves a generated file whose postimage changed before rollback instead of deleting user data', () => {
    const root = fixture();
    const token = tokenFor(root);
    const externallyChanged = join(
      root,
      'performance-benchmark',
      'src',
      'main',
      'assets',
      'androidbuildmcp-performance-config.json'
    );

    const result = applyPerformanceSetup(
      { cwd: root, confirmationToken: token },
      {
        beforePromotion: (path) => {
          if (path.endsWith('settings.gradle.kts')) {
            writeFileSync(externallyChanged, '{"user":"replacement"}\n');
            throw new Error('injected promotion failure after external replacement');
          }
        }
      }
    );

    expect(result).toMatchObject({ status: 'failed' });
    expect(readFileSync(externallyChanged, 'utf8')).toBe('{"user":"replacement"}\n');
    expect(result.recoveryActions.join('\n')).toContain('Preserved');
    expect(readFileSync(join(root, 'settings.gradle.kts'), 'utf8')).not.toContain('performance-benchmark');
    expect(readFileSync(join(root, 'build.gradle.kts'), 'utf8')).not.toContain('androidx.baselineprofile');
  });

  it('rejects a project-root replacement even if a later descendant could be moved intact', () => {
    const root = fixture();
    const holding = temporaryDirectory();
    const movedRoot = join(holding, 'moved-project');
    const token = tokenFor(root);

    const result = applyPerformanceSetup(
      { cwd: root, confirmationToken: token },
      {
        beforePromotion: (path) => {
          if (path.endsWith('app/build.gradle.kts')) {
            renameSync(root, movedRoot);
            mkdirSync(root);
          }
        }
      }
    );

    expect(result).toMatchObject({ status: 'blocked', classification: 'PERFORMANCE_SETUP_CONFLICT' });
    expect(readFileSync(join(movedRoot, 'app/build.gradle.kts'), 'utf8')).not.toContain('androidx.baselineprofile');
    expect(result.recoveryActions.join('\n')).toContain('Preserved');
  });
});
