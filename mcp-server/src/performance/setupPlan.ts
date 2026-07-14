import { createHash, randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { parsePerformanceConfig } from './config.js';
import { inspectPerformanceProject } from './projectInspection.js';
import {
  PERFORMANCE_BENCHMARK_MODULE,
  PERFORMANCE_SETUP_MARKER,
  readPerformancePathText,
  scanStaticGradleBlocks,
  type ExistingPerformancePathSnapshot,
  type PerformancePathSnapshot
} from '../project/performanceGradle.js';
import {
  samePerformanceSetupSnapshot,
  snapshotPerformanceSetupPath
} from '../project/performanceSetupFs.js';
import type { PerformanceConfig } from './types.js';

const CONFIG_DIRECTORY = '.android-performance';
const CONFIG_FILE = 'config.json';
const BENCHMARK_DIRECTORY = 'performance-benchmark';
const DEFAULT_TOKEN_TTL_MS = 5 * 60 * 1000;
const MAX_TOKEN_TTL_MS = 30 * 60 * 1000;
// These values intentionally mirror the sole scaffold compatibility row.
const BENCHMARK_NAMESPACE = 'androidbuildmcp.performance';
const SUPPORTED_COMPILE_SDK_RELEASE = 36;
const SUPPORTED_COMPILE_SDK_MINOR_API = 1;

export interface PlanPerformanceSetupInput {
  readonly cwd: string;
  /** A full versioned config is required for a pristine project. */
  readonly configuration?: unknown;
}

export interface PerformanceSetupPlanDependencies {
  readonly now?: () => number;
  readonly tokenTtlMs?: number;
}

export type PerformanceSetupChange =
  | {
      readonly operation: 'patchFile';
      readonly path: string;
      readonly reason: string;
      readonly snapshot: ExistingPerformancePathSnapshot;
      readonly before: string;
      readonly after: string;
    }
  | {
      readonly operation: 'createFile';
      readonly path: string;
      readonly reason: string;
      readonly snapshot: Extract<PerformancePathSnapshot, { readonly exists: false }>;
      readonly before: null;
      readonly after: string;
    }
  | {
      readonly operation: 'createDirectory';
      readonly path: string;
      readonly reason: string;
      readonly snapshot: Extract<PerformancePathSnapshot, { readonly exists: false }>;
      readonly before: null;
      readonly after: null;
    };

export interface PerformanceSetupReview {
  readonly version: 1;
  readonly cwd: string;
  readonly compatibility: {
    readonly gradleVersion: '9.1.0';
    readonly agpVersion: '9.0.1';
    readonly requiredJdk: 17;
    readonly macrobenchmarkVersion: '1.5.0-alpha07';
    readonly baselineProfilePluginVersion: '1.5.0-alpha07';
    readonly profileInstallerVersion: '1.4.1';
  };
  readonly targetModule: string;
  readonly paths: readonly string[];
  readonly changes: readonly PerformanceSetupChange[];
  /** Every unchanged inspection input that must still match at confirmation time. */
  readonly snapshots: readonly PerformancePathSnapshot[];
  readonly digest: string;
}

export interface PerformanceSetupPlan extends PerformanceSetupReview {
  readonly expiresAt: number;
  readonly confirmationToken: string;
}

/**
 * Exact before/after review material for a setup that cannot safely be
 * auto-applied. There is deliberately no confirmation token: a caller must
 * perform the shown existing-file patches through a trusted/manual workflow.
 */
export interface PerformanceSetupManualPlan extends PerformanceSetupReview {
  readonly automaticApply: 'unavailable';
  readonly automaticApplyReason: string;
}

export interface PerformanceSetupPlanReady {
  readonly status: 'ready';
  readonly plan: PerformanceSetupPlan;
}

export interface PerformanceSetupPlanBlocked {
  readonly status: 'blocked';
  readonly classification:
    | 'PERFORMANCE_CONFIG_INVALID'
    | 'PERFORMANCE_PROJECT_UNSUPPORTED'
    | 'PERFORMANCE_SETUP_CONFLICT';
  readonly reason: string;
  readonly nextActions: readonly string[];
}

export interface PerformanceSetupPlanManualRequired {
  readonly status: 'manual_required';
  readonly classification: 'PERFORMANCE_SETUP_CONFLICT';
  readonly reason: string;
  readonly plan: PerformanceSetupManualPlan;
  readonly nextActions: readonly string[];
}

export type PlanPerformanceSetupResult = PerformanceSetupPlanReady | PerformanceSetupPlanManualRequired | PerformanceSetupPlanBlocked;

export interface ConsumePerformanceSetupPlanInput {
  readonly cwd: string;
  readonly confirmationToken: string;
}

export interface ConsumePerformanceSetupPlanDependencies {
  readonly now?: () => number;
}

export type ConsumePerformanceSetupPlanResult =
  | { readonly status: 'ready'; readonly plan: PerformanceSetupPlan }
  | {
      readonly status: 'blocked';
      readonly classification: 'PERFORMANCE_CONFIRMATION_EXPIRED' | 'PERFORMANCE_SETUP_CONFLICT';
      readonly reason: string;
      readonly nextActions: readonly string[];
    };

interface StoredPlan {
  readonly cwd: string;
  readonly digest: string;
  readonly expiresAt: number;
  readonly plan: PerformanceSetupPlan;
}

const pendingPlans = new Map<string, StoredPlan>();

export function planPerformanceSetup(
  input: PlanPerformanceSetupInput,
  dependencies: PerformanceSetupPlanDependencies = {}
): PlanPerformanceSetupResult {
  const now = dependencies.now ?? Date.now;
  const projectRoot = resolve(input.cwd);
  pruneExpiredPlans(now());

  const inspected = inspectPerformanceProject({ cwd: projectRoot });
  if (inspected.status === 'unsupported') {
    return blocked(
      'PERFORMANCE_PROJECT_UNSUPPORTED',
      'The project does not match the only fixture-proven automatic setup compatibility row.',
      inspected.nextActions
    );
  }
  if (inspected.status === 'ownership_conflict') {
    return blocked(
      'PERFORMANCE_SETUP_CONFLICT',
      'Existing, partial, marker-owned, or user-owned benchmark setup must be resolved manually before automatic setup.',
      inspected.nextActions
    );
  }
  if (inspected.gradle.state !== 'accepted' || inspected.gradle.compatibility.state !== 'supported_layout') {
    return blocked(
      'PERFORMANCE_PROJECT_UNSUPPORTED',
      'Automatic setup is available only for the Gradle 9.1.0 / AGP 9.0.1 / JDK 17 fixture row.',
      ['Use the manual performance setup route for this project.']
    );
  }
  const parsedConfiguration = parsePlannedConfiguration(input.configuration, inspected.gradle.target.projectPath);
  if (parsedConfiguration === null) {
    return blocked(
      'PERFORMANCE_CONFIG_INVALID',
      'A full valid configuration with the inspected target module is required before generating a setup plan.',
      ['Provide the reviewed .android-performance/config.json content as configuration and request a new plan.']
    );
  }

  if (inspected.setup.state === 'recognized' && inspected.configuration.state === 'missing') {
    try {
      return readyPlan(buildConfigurationOnlyPlan(projectRoot, inspected.gradle, parsedConfiguration, now, dependencies.tokenTtlMs));
    } catch (error: unknown) {
      return blocked(
        'PERFORMANCE_SETUP_CONFLICT',
        `The project changed or became unsafe while its configuration-only plan was being prepared: ${safeErrorCode(error)}.`,
        ['Reinspect the project and request a new setup plan.']
      );
    }
  }
  if (inspected.setup.state !== 'absent' || inspected.configuration.state !== 'missing') {
    return blocked(
      'PERFORMANCE_SETUP_CONFLICT',
      'Automatic setup requires either a pristine project or a recognized benchmark chain with only its missing versioned configuration.',
      ['Preserve the existing setup and resolve ownership manually before requesting a new plan.']
    );
  }
  if (hasRootPerformancePluginDeclaration(inspected.gradle.rootBuild.plugins, inspected.gradle.rootPluginAliases)) {
    return blocked(
      'PERFORMANCE_SETUP_CONFLICT',
      'The root plugins block already declares, resolves to, or cannot safely resolve com.android.test/androidx.baselineprofile ownership, so automatic setup cannot safely take ownership of either declaration.',
      ['Keep the existing root plugin ownership and complete the reviewed performance setup manually.']
    );
  }

  try {
    const plan = buildPlan(projectRoot, inspected.gradle, parsedConfiguration, now, dependencies.tokenTtlMs);
    if (plan.changes.some((change) => change.operation === 'patchFile')) {
      return Object.freeze({
        status: 'manual_required' as const,
        classification: 'PERFORMANCE_SETUP_CONFLICT' as const,
        reason: 'Automatic setup cannot safely rewrite existing files because this runtime has no inode-conditional final-leaf compare-and-swap.',
        plan: manualOnlyPlan(plan),
        nextActions: Object.freeze([
          'Review the exact before/after patches in this plan and apply the existing-file changes manually through a trusted workflow.',
          'Request a fresh plan before any later automatic create-only operation.'
        ])
      });
    }
    return readyPlan(plan);
  } catch (error: unknown) {
    return blocked(
      'PERFORMANCE_SETUP_CONFLICT',
      `The project changed or became unsafe while its setup plan was being prepared: ${safeErrorCode(error)}.`,
      ['Reinspect the project and request a new setup plan.']
    );
  }
}

function readyPlan(plan: PerformanceSetupPlan): PerformanceSetupPlanReady {
  pendingPlans.set(plan.confirmationToken, Object.freeze({
    cwd: plan.cwd,
    digest: plan.digest,
    expiresAt: plan.expiresAt,
    plan
  }));
  return Object.freeze({ status: 'ready' as const, plan });
}

/**
 * Confirmation material intentionally lives only in this module process. It is
 * deleted before any transaction check, so a rejected confirmation cannot be
 * replayed after a race or a mismatched CWD attempt.
 */
export function consumePerformanceSetupPlan(
  input: ConsumePerformanceSetupPlanInput,
  dependencies: ConsumePerformanceSetupPlanDependencies = {}
): ConsumePerformanceSetupPlanResult {
  const token = input.confirmationToken;
  const stored = pendingPlans.get(token);
  if (stored === undefined) {
    return consumeBlocked(
      'PERFORMANCE_CONFIRMATION_EXPIRED',
      'The performance setup confirmation token is unknown, expired, or was already consumed.',
      ['Request a new setup plan and confirm its exact token once.']
    );
  }
  pendingPlans.delete(token);

  const cwd = resolve(input.cwd);
  if (cwd !== stored.cwd) {
    return consumeBlocked(
      'PERFORMANCE_SETUP_CONFLICT',
      'The confirmation token is bound to a different canonical project directory.',
      ['Request and confirm a new setup plan from the intended project directory.']
    );
  }
  const now = (dependencies.now ?? Date.now)();
  if (!Number.isSafeInteger(now) || now >= stored.expiresAt) {
    return consumeBlocked(
      'PERFORMANCE_CONFIRMATION_EXPIRED',
      'The performance setup confirmation token expired before it was applied.',
      ['Request a new setup plan and confirm it before the expiry time.']
    );
  }
  if (stored.plan.confirmationToken !== token || stored.plan.cwd !== cwd || stored.plan.digest !== stored.digest) {
    return consumeBlocked(
      'PERFORMANCE_SETUP_CONFLICT',
      'The process-local confirmation record no longer matches its canonical plan.',
      ['Request a new setup plan.']
    );
  }
  return Object.freeze({ status: 'ready' as const, plan: stored.plan });
}

function buildPlan(
  root: string,
  gradle: Extract<ReturnType<typeof inspectPerformanceProject>['gradle'], { readonly state: 'accepted' }>,
  configuration: PerformanceConfig,
  now: () => number,
  requestedTtlMs: number | undefined
): PerformanceSetupPlan {
  const settingsRead = readExactCurrentText(root, gradle.settings.snapshot);
  const rootRead = readExactCurrentText(root, gradle.rootBuild.snapshot);
  const targetRead = readExactCurrentText(root, gradle.target.build.snapshot);
  const settingsPath = settingsRead.snapshot.path;
  const rootBuildPath = rootRead.snapshot.path;
  const targetBuildPath = targetRead.snapshot.path;
  const dsl = gradle.target.dsl;
  if (gradle.settings.dsl !== dsl || gradle.rootBuild.dsl !== dsl) {
    throw new Error('MIXED_GRADLE_DSL');
  }

  const settingsAfter = appendSettingsInclude(settingsRead.text, dsl);
  const rootAfter = patchRootPlugins(rootRead.text, dsl);
  const targetAfter = patchTargetBuild(targetRead.text, dsl);
  const configDirectory = join(root, CONFIG_DIRECTORY);
  const configPath = join(configDirectory, CONFIG_FILE);
  const benchmarkDirectory = join(root, BENCHMARK_DIRECTORY);
  const benchmarkBuildPath = join(benchmarkDirectory, dsl === 'kts' ? 'build.gradle.kts' : 'build.gradle');
  const sourceDirectory = join(benchmarkDirectory, 'src');
  const mainDirectory = join(sourceDirectory, 'main');
  const assetsDirectory = join(mainDirectory, 'assets');
  const javaDirectory = join(mainDirectory, 'java');
  const packageDirectory = join(javaDirectory, 'androidbuildmcp');
  const harnessDirectory = join(packageDirectory, 'performance');
  const manifestPath = join(mainDirectory, 'AndroidManifest.xml');
  const assetPath = join(assetsDirectory, 'androidbuildmcp-performance-config.json');
  const harnessPath = join(harnessDirectory, 'GeneratedMacrobenchmark.java');

  const expectedMissing = [
    configDirectory,
    configPath,
    benchmarkDirectory,
    sourceDirectory,
    mainDirectory,
    assetsDirectory,
    javaDirectory,
    packageDirectory,
    harnessDirectory,
    benchmarkBuildPath,
    manifestPath,
    assetPath,
    harnessPath
  ].map((path) => requireMissingSnapshot(snapshotPerformanceSetupPath(root, path)));

  const changes: PerformanceSetupChange[] = [
    patchChange(settingsPath, 'Include the dedicated plugin-owned performance benchmark module.', settingsRead.snapshot, settingsRead.text, settingsAfter),
    patchChange(rootBuildPath, 'Declare the fixture-pinned benchmark and Baseline Profile plugins without altering the version catalog.', rootRead.snapshot, rootRead.text, rootAfter),
    patchChange(targetBuildPath, 'Attach the Baseline Profile plugin, profile dependency, and ProfileInstaller to the selected application module.', targetRead.snapshot, targetRead.text, targetAfter),
    directoryChange(configDirectory, 'Create the dedicated versioned performance configuration directory.', expectedMissing[0]!),
    fileChange(configPath, 'Create the reviewed versioned performance configuration.', expectedMissing[1]!, renderConfiguration(configuration)),
    directoryChange(benchmarkDirectory, 'Create the dedicated plugin-owned benchmark module.', expectedMissing[2]!),
    directoryChange(sourceDirectory, 'Create the plugin-owned benchmark source tree.', expectedMissing[3]!),
    directoryChange(mainDirectory, 'Create the plugin-owned benchmark main source directory.', expectedMissing[4]!),
    directoryChange(assetsDirectory, 'Create the generated benchmark configuration asset directory.', expectedMissing[5]!),
    directoryChange(javaDirectory, 'Create the generic Java instrumentation harness source directory.', expectedMissing[6]!),
    directoryChange(packageDirectory, 'Create the generated Java package directory.', expectedMissing[7]!),
    directoryChange(harnessDirectory, 'Create the generated Java harness package directory.', expectedMissing[8]!),
    fileChange(benchmarkBuildPath, 'Create the owned Macrobenchmark and Baseline Profile module build script.', expectedMissing[9]!, renderBenchmarkBuild(dsl, configuration.target.module)),
    fileChange(manifestPath, 'Create the minimal owned instrumentation manifest.', expectedMissing[10]!, renderManifest(configuration.target.applicationId)),
    fileChange(assetPath, 'Create the generated asset consumed by the generic Java instrumentation harness.', expectedMissing[11]!, renderHarnessAsset(configuration)),
    fileChange(harnessPath, 'Create the generic Java instrumentation harness that proves the generated configuration asset is readable.', expectedMissing[12]!, renderHarness())
  ];
  const snapshots = uniqueSnapshots([
    ...gradle.snapshots,
    ...expectedMissing,
    snapshotPerformanceSetupPath(root, dirname(configDirectory)),
    snapshotPerformanceSetupPath(root, dirname(benchmarkDirectory))
  ]);
  return finalizePlan(root, gradle.target.projectPath, changes, snapshots, now, requestedTtlMs);
}

function buildConfigurationOnlyPlan(
  root: string,
  gradle: Extract<ReturnType<typeof inspectPerformanceProject>['gradle'], { readonly state: 'accepted' }>,
  configuration: PerformanceConfig,
  now: () => number,
  requestedTtlMs: number | undefined
): PerformanceSetupPlan {
  const configDirectory = join(root, CONFIG_DIRECTORY);
  const configPath = join(configDirectory, CONFIG_FILE);
  const directorySnapshot = snapshotPerformanceSetupPath(root, configDirectory);
  const configSnapshot = requireMissingSnapshot(snapshotPerformanceSetupPath(root, configPath));
  const changes: PerformanceSetupChange[] = [];
  if (!directorySnapshot.exists) {
    changes.push(directoryChange(configDirectory, 'Create the dedicated versioned performance configuration directory.', directorySnapshot));
  } else if (directorySnapshot.kind !== 'directory') {
    throw new Error('SETUP_PATH_ALREADY_EXISTS');
  }
  changes.push(fileChange(
    configPath,
    'Create the reviewed versioned performance configuration without changing the recognized benchmark chain.',
    configSnapshot,
    renderConfiguration(configuration)
  ));
  const snapshots = uniqueSnapshots([
    ...gradle.snapshots,
    directorySnapshot,
    configSnapshot,
    snapshotPerformanceSetupPath(root, dirname(configDirectory))
  ]);
  return finalizePlan(root, gradle.target.projectPath, changes, snapshots, now, requestedTtlMs);
}

function finalizePlan(
  root: string,
  targetModule: string,
  changes: readonly PerformanceSetupChange[],
  snapshots: readonly PerformancePathSnapshot[],
  now: () => number,
  requestedTtlMs: number | undefined
): PerformanceSetupPlan {
  const orderedChanges = [...changes].sort((left, right) => compareStrings(left.path, right.path));
  const paths = orderedChanges.map((change) => change.path);
  const expiresAt = checkedExpiry(now, requestedTtlMs);
  const compatibility = Object.freeze({
    gradleVersion: '9.1.0' as const,
    agpVersion: '9.0.1' as const,
    requiredJdk: 17 as const,
    macrobenchmarkVersion: '1.5.0-alpha07' as const,
    baselineProfilePluginVersion: '1.5.0-alpha07' as const,
    profileInstallerVersion: '1.4.1' as const
  });
  const digestPayload = {
    version: 1,
    cwd: root,
    targetModule,
    compatibility,
    expiresAt,
    paths,
    changes: orderedChanges.map(digestChange),
    snapshots
  };
  const digest = createHash('sha256').update(canonicalJson(digestPayload), 'utf8').digest('hex');
  const confirmationToken = randomBytes(32).toString('base64url');
  return deepFreeze({
    version: 1 as const,
    cwd: root,
    compatibility,
    targetModule,
    paths,
    changes: orderedChanges,
    snapshots,
    digest,
    expiresAt,
    confirmationToken
  });
}

function parsePlannedConfiguration(input: unknown, targetModule: string): PerformanceConfig | null {
  if (input === undefined) {
    return null;
  }
  const parsed = parsePerformanceConfig(input);
  if (!parsed.ok || parsed.config.target.module !== targetModule) {
    return null;
  }
  return parsed.config;
}

function readExactCurrentText(root: string, expected: ExistingPerformancePathSnapshot): { readonly snapshot: ExistingPerformancePathSnapshot; readonly text: string } {
  const read = readPerformancePathText(root, expected.path);
  if (!read.snapshot.exists || read.snapshot.kind !== 'file' || read.text === null || !samePerformanceSetupSnapshot(expected, read.snapshot)) {
    throw new Error('STALE_SOURCE');
  }
  return Object.freeze({ snapshot: read.snapshot, text: read.text });
}

function appendSettingsInclude(source: string, dsl: 'kts' | 'groovy'): string {
  const newline = newlineFor(source);
  const include = dsl === 'kts' ? 'include(":performance-benchmark")' : "include ':performance-benchmark'";
  return `${trimTrailingNewlines(source)}${newline}// ${PERFORMANCE_SETUP_MARKER}${newline}${include}${newline}`;
}

function patchRootPlugins(source: string, dsl: 'kts' | 'groovy'): string {
  const newline = newlineFor(source);
  const declarations = dsl === 'kts'
    ? [
        `  // ${PERFORMANCE_SETUP_MARKER}`,
        '  id("com.android.test") version "1.5.0-alpha07" apply false',
        '  id("androidx.baselineprofile") version "1.5.0-alpha07" apply false'
      ]
    : [
        `  // ${PERFORMANCE_SETUP_MARKER}`,
        "  id 'com.android.test' version '1.5.0-alpha07' apply false",
        "  id 'androidx.baselineprofile' version '1.5.0-alpha07' apply false"
      ];
  return insertIntoExactlyOneBlock(source, 'plugins', declarations.join(newline), newline, dsl);
}

function patchTargetBuild(source: string, dsl: 'kts' | 'groovy'): string {
  const newline = newlineFor(source);
  const plugin = dsl === 'kts'
    ? [`  // ${PERFORMANCE_SETUP_MARKER}`, '  id("androidx.baselineprofile")'].join(newline)
    : [`  // ${PERFORMANCE_SETUP_MARKER}`, "  id 'androidx.baselineprofile'"].join(newline);
  const dependencies = dsl === 'kts'
    ? [
        '  baselineProfile(project(":performance-benchmark"))',
        '  implementation("androidx.profileinstaller:profileinstaller:1.4.1")'
      ].join(newline)
    : [
        "  baselineProfile project(':performance-benchmark')",
        "  implementation 'androidx.profileinstaller:profileinstaller:1.4.1'"
      ].join(newline);
  const patched = insertIntoNamedBlocks(source, new Map([
    ['plugins', plugin],
    ['dependencies', dependencies]
  ]), newline, dsl);
  const baselineProfile = dsl === 'kts'
    ? ['// ' + PERFORMANCE_SETUP_MARKER, 'baselineProfile {', '  saveInSrc = false', '}'].join(newline)
    : ['// ' + PERFORMANCE_SETUP_MARKER, 'baselineProfile {', '  saveInSrc false', '}'].join(newline);
  return `${trimTrailingNewlines(patched)}${newline}${baselineProfile}${newline}`;
}

function insertIntoExactlyOneBlock(
  source: string,
  name: 'plugins' | 'dependencies',
  contents: string,
  newline: string,
  dsl: 'kts' | 'groovy'
): string {
  return insertIntoNamedBlocks(source, new Map([[name, contents]]), newline, dsl);
}

function insertIntoNamedBlocks(
  source: string,
  additions: ReadonlyMap<string, string>,
  newline: string,
  dsl: 'kts' | 'groovy'
): string {
  const scanned = scanStaticGradleBlocks(source, dsl);
  if (!scanned.ok) {
    throw new Error('STATIC_BLOCK_SCAN_REJECTED');
  }
  const selected = [...additions.keys()].map((name) => {
    const blocks = scanned.blocks.filter((block) => block.name === name);
    if (blocks.length !== 1) {
      throw new Error('EXPECTED_STATIC_BLOCK_MISSING');
    }
    return { block: blocks[0]!, contents: additions.get(name)! };
  });
  let patched = source;
  for (const { block, contents } of selected.sort((left, right) => right.block.bodyEnd - left.block.bodyEnd)) {
    const prefix = source.slice(0, block.bodyEnd).endsWith(newline) ? '' : newline;
    patched = `${patched.slice(0, block.bodyEnd)}${prefix}${contents}${newline}${patched.slice(block.bodyEnd)}`;
  }
  return patched;
}

function renderConfiguration(configuration: PerformanceConfig): string {
  return `${JSON.stringify(configuration, null, 2)}\n`;
}

function renderBenchmarkBuild(dsl: 'kts' | 'groovy', targetModule: string): string {
  if (dsl === 'groovy') {
    return [
      `// ${PERFORMANCE_SETUP_MARKER}`,
      'plugins {',
      "  id 'com.android.test'",
      "  id 'androidx.baselineprofile'",
      '}',
      '',
      'android {',
      `  namespace '${BENCHMARK_NAMESPACE}'`,
      '  compileSdk {',
      `    version = release(${SUPPORTED_COMPILE_SDK_RELEASE}) {`,
      `      minorApiLevel = ${SUPPORTED_COMPILE_SDK_MINOR_API}`,
      '    }',
      '  }',
      `  targetProjectPath '${targetModule}'`,
      '}',
      '',
      'dependencies {',
      "  implementation 'androidx.benchmark:benchmark-macro-junit4:1.5.0-alpha07'",
      "  implementation 'androidx.test:runner:1.6.2'",
      "  implementation 'androidx.test.ext:junit:1.2.1'",
      '}'
    ].join('\n').concat('\n');
  }
  return [
    `// ${PERFORMANCE_SETUP_MARKER}`,
    'plugins {',
    '  id("com.android.test")',
    '  id("androidx.baselineprofile")',
    '}',
    '',
    'android {',
    `  namespace = "${BENCHMARK_NAMESPACE}"`,
    '  compileSdk {',
    `    version = release(${SUPPORTED_COMPILE_SDK_RELEASE}) {`,
    `      minorApiLevel = ${SUPPORTED_COMPILE_SDK_MINOR_API}`,
    '    }',
    '  }',
    `  targetProjectPath = "${targetModule}"`,
    '}',
    '',
    'dependencies {',
    '  implementation("androidx.benchmark:benchmark-macro-junit4:1.5.0-alpha07")',
    '  implementation("androidx.test:runner:1.6.2")',
    '  implementation("androidx.test.ext:junit:1.2.1")',
    '}'
  ].join('\n').concat('\n');
}

function renderManifest(applicationId: string): string {
  return [
    `<!-- ${PERFORMANCE_SETUP_MARKER} -->`,
    `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${BENCHMARK_NAMESPACE}">`,
    `  <instrumentation android:name="androidx.test.runner.AndroidJUnitRunner" android:targetPackage="${xmlAttribute(applicationId)}" />`,
    '</manifest>',
    ''
  ].join('\n');
}

function hasRootPerformancePluginDeclaration(
  plugins: readonly { readonly id: string | null }[],
  aliases: readonly { readonly pluginId: string | null }[]
): boolean {
  return (
    plugins.some(
      (plugin) => plugin.id === 'com.android.test' || plugin.id === 'androidx.baselineprofile'
    ) ||
    aliases.some(
      (alias) =>
        alias.pluginId === null ||
        alias.pluginId === 'com.android.test' ||
        alias.pluginId === 'androidx.baselineprofile'
    )
  );
}

function manualOnlyPlan(plan: PerformanceSetupPlan): PerformanceSetupManualPlan {
  const { confirmationToken: _confirmationToken, expiresAt: _expiresAt, ...review } = plan;
  return deepFreeze({
    ...review,
    automaticApply: 'unavailable' as const,
    automaticApplyReason: 'Existing-file patches require an inode-conditional final-leaf compare-and-swap that Node/POSIX does not expose.'
  });
}

function renderHarnessAsset(configuration: PerformanceConfig): string {
  return `${JSON.stringify({
    ownershipMarker: PERFORMANCE_SETUP_MARKER,
    applicationId: configuration.target.applicationId,
    targetModule: configuration.target.module,
    variant: configuration.target.variant,
    scenarios: configuration.scenarios
  }, null, 2)}\n`;
}

function renderHarness(): string {
  return renderGeneratedMacrobenchmarkHarness();
}

/** The owned Java source is deliberately generic, but it executes config-backed Macrobenchmark work rather than an asset-read smoke test. */
export function renderGeneratedMacrobenchmarkHarness(): string {
  return [
    `// ${PERFORMANCE_SETUP_MARKER}`,
    'package androidbuildmcp.performance;',
    '',
    'import androidx.benchmark.macro.CompilationMode;',
    'import androidx.benchmark.macro.MacrobenchmarkScope;',
    'import androidx.benchmark.macro.StartupMode;',
    'import androidx.benchmark.macro.StartupTimingMetric;',
    'import androidx.benchmark.macro.junit4.BaselineProfileRule;',
    'import androidx.benchmark.macro.junit4.MacrobenchmarkRule;',
    'import androidx.test.ext.junit.runners.AndroidJUnit4;',
    'import androidx.test.platform.app.InstrumentationRegistry;',
    'import androidx.test.uiautomator.By;',
    'import androidx.test.uiautomator.BySelector;',
    'import androidx.test.uiautomator.Direction;',
    'import androidx.test.uiautomator.UiDevice;',
    'import androidx.test.uiautomator.UiObject2;',
    'import java.io.ByteArrayOutputStream;',
    'import java.io.InputStream;',
    'import java.util.Arrays;',
    'import kotlin.Unit;',
    'import org.json.JSONArray;',
    'import org.json.JSONObject;',
    'import org.junit.Rule;',
    'import org.junit.Test;',
    'import org.junit.runner.RunWith;',
    '',
    '/** Plugin-owned generic Macrobenchmark harness driven only by the reviewed generated config asset. */',
    '@RunWith(AndroidJUnit4.class)',
    'public final class GeneratedMacrobenchmark {',
    '  @Rule public final MacrobenchmarkRule benchmarkRule = new MacrobenchmarkRule();',
    '  @Rule public final BaselineProfileRule baselineProfileRule = new BaselineProfileRule();',
    '',
    '  @Test',
    '  public void measureConfiguredScenarios() throws Exception {',
    '    JSONObject config = readConfig();',
    '    JSONArray scenarios = config.getJSONArray("scenarios");',
    '    if (scenarios.length() == 0) {',
    '      throw new AssertionError("Generated performance configuration has no scenarios.");',
    '    }',
    '    String scenarioId = InstrumentationRegistry.getArguments().getString("androidbuildmcpScenarioId");',
    '    JSONObject scenario = findScenario(scenarios, scenarioId);',
    '    UiDevice device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());',
    '    benchmarkRule.measureRepeated(',
    '        config.getString("applicationId"),',
    '        Arrays.asList(new StartupTimingMetric()),',
    '        CompilationMode.DEFAULT,',
    '        startupMode(scenario),',
    '        5,',
    '        scope -> {',
    '          return Unit.INSTANCE;',
    '        },',
    '        scope -> {',
    '          runScenario(scope, device, scenario.getJSONArray("actions"));',
    '          return Unit.INSTANCE;',
    '        });',
    '  }',
    '',
    '  @Test',
    '  public void generateConfiguredBaselineProfile() throws Exception {',
    '    JSONObject config = readConfig();',
    '    JSONObject scenario = findScenario(config.getJSONArray("scenarios"), InstrumentationRegistry.getArguments().getString("androidbuildmcpScenarioId"));',
    '    UiDevice device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation());',
    '    baselineProfileRule.collect(',
    '        config.getString("applicationId"),',
    '        5,',
    '        3,',
    '        "androidbuildmcp-" + scenario.getString("id"),',
    '        "startup".equals(scenario.getString("kind")),',
    '        true,',
    '        rule -> Boolean.TRUE,',
    '        scope -> {',
    '          runScenario(scope, device, scenario.getJSONArray("actions"));',
    '          return Unit.INSTANCE;',
    '        });',
    '  }',
    '',
    '  private static JSONObject findScenario(JSONArray scenarios, String scenarioId) throws Exception {',
    '    if (scenarioId == null || scenarioId.length() == 0) {',
    '      throw new AssertionError("androidbuildmcpScenarioId instrumentation argument is required.");',
    '    }',
    '    for (int index = 0; index < scenarios.length(); index += 1) {',
    '      JSONObject scenario = scenarios.getJSONObject(index);',
    '      if (scenarioId.equals(scenario.getString("id"))) return scenario;',
    '    }',
    '    throw new AssertionError("Requested scenario is not in the reviewed configuration: " + scenarioId);',
    '  }',
    '',
    '  private static JSONObject readConfig() throws Exception {',
    '    InputStream stream = InstrumentationRegistry.getInstrumentation().getContext().getAssets().open("androidbuildmcp-performance-config.json");',
    '    ByteArrayOutputStream bytes = new ByteArrayOutputStream();',
    '    byte[] buffer = new byte[1024];',
    '    for (int count; (count = stream.read(buffer)) != -1; ) {',
    '      bytes.write(buffer, 0, count);',
    '    }',
    '    stream.close();',
    '    JSONObject config = new JSONObject(bytes.toString("UTF-8"));',
    '    if (!config.has("applicationId") || !config.has("targetModule") || !config.has("scenarios")) {',
    '      throw new AssertionError("Generated performance configuration is incomplete.");',
    '    }',
    '    return config;',
    '  }',
    '',
    '  private static void runScenario(MacrobenchmarkScope scope, UiDevice device, JSONArray actions) throws Exception {',
    '    for (int index = 0; index < actions.length(); index += 1) {',
    '      JSONObject action = actions.getJSONObject(index);',
    '      String type = action.getString("type");',
    '      if ("launch".equals(type)) {',
    '        scope.startActivityAndWait();',
    '      } else if ("waitForIdle".equals(type)) {',
    '        device.waitForIdle(action.getLong("timeoutMs"));',
    '      } else {',
    '        UiObject2 target = requireTarget(device, action.getJSONObject("selector"));',
    '        if ("tap".equals(type)) {',
    '          target.click();',
    '        } else if ("typeText".equals(type)) {',
    '          target.setText(action.getString("text"));',
    '        } else if ("swipe".equals(type)) {',
    '          target.swipe(direction(action.getString("direction")), swipePercent(action.getString("distance")));',
    '        } else {',
    '          throw new AssertionError("Unsupported generated scenario action: " + type);',
    '        }',
    '      }',
    '    }',
    '  }',
    '',
    '  private static UiObject2 requireTarget(UiDevice device, JSONObject selector) throws Exception {',
    '    BySelector by;',
    '    if (selector.has("resourceId")) {',
    '      by = By.res(selector.getString("resourceId"));',
    '    } else if (selector.has("contentDescription")) {',
    '      by = By.desc(selector.getString("contentDescription"));',
    '    } else if (selector.has("text")) {',
    '      by = By.text(selector.getString("text"));',
    '    } else {',
    '      by = By.clazz(selector.getString("className"));',
    '    }',
    '    UiObject2 target = device.findObject(by);',
    '    if (target == null) {',
    '      throw new AssertionError("Configured UI selector did not match a target.");',
    '    }',
    '    return target;',
    '  }',
    '',
    '  private static Direction direction(String value) {',
    '    if ("up".equals(value)) return Direction.UP;',
    '    if ("down".equals(value)) return Direction.DOWN;',
    '    if ("left".equals(value)) return Direction.LEFT;',
    '    if ("right".equals(value)) return Direction.RIGHT;',
    '    throw new IllegalArgumentException("Unsupported swipe direction: " + value);',
    '  }',
    '',
    '  private static StartupMode startupMode(JSONObject scenario) throws Exception {',
    '    JSONArray actions = scenario.getJSONArray("actions");',
    '    for (int index = 0; index < actions.length(); index += 1) {',
    '      JSONObject action = actions.getJSONObject(index);',
    '      if ("launch".equals(action.getString("type"))) {',
    '        return "cold".equals(action.getString("mode")) ? StartupMode.COLD : StartupMode.WARM;',
    '      }',
    '    }',
    '    return null;',
    '  }',
    '',
    '  private static float swipePercent(String value) {',
    '    if ("short".equals(value)) return 0.25f;',
    '    if ("medium".equals(value)) return 0.50f;',
    '    if ("long".equals(value)) return 0.75f;',
    '    throw new IllegalArgumentException("Unsupported swipe distance: " + value);',
    '  }',
    '}',
    ''
  ].join('\n');
}

function patchChange(
  path: string,
  reason: string,
  snapshot: ExistingPerformancePathSnapshot,
  before: string,
  after: string
): PerformanceSetupChange {
  return Object.freeze({ operation: 'patchFile' as const, path, reason, snapshot, before, after });
}

function fileChange(
  path: string,
  reason: string,
  snapshot: Extract<PerformancePathSnapshot, { readonly exists: false }>,
  after: string
): PerformanceSetupChange {
  return Object.freeze({ operation: 'createFile' as const, path, reason, snapshot, before: null, after });
}

function directoryChange(
  path: string,
  reason: string,
  snapshot: Extract<PerformancePathSnapshot, { readonly exists: false }>
): PerformanceSetupChange {
  return Object.freeze({ operation: 'createDirectory' as const, path, reason, snapshot, before: null, after: null });
}

function requireMissingSnapshot(snapshot: PerformancePathSnapshot): Extract<PerformancePathSnapshot, { readonly exists: false }> {
  if (snapshot.exists) {
    throw new Error('SETUP_PATH_ALREADY_EXISTS');
  }
  return snapshot;
}

function checkedExpiry(now: () => number, requestedTtlMs: number | undefined): number {
  const issuedAt = now();
  const ttl = requestedTtlMs ?? DEFAULT_TOKEN_TTL_MS;
  if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(ttl) || ttl <= 0 || ttl > MAX_TOKEN_TTL_MS) {
    throw new Error('INVALID_TOKEN_TTL');
  }
  const expiresAt = issuedAt + ttl;
  if (!Number.isSafeInteger(expiresAt)) {
    throw new Error('INVALID_TOKEN_EXPIRY');
  }
  return expiresAt;
}

function uniqueSnapshots(snapshots: readonly PerformancePathSnapshot[]): readonly PerformancePathSnapshot[] {
  const paths = new Map<string, PerformancePathSnapshot>();
  for (const snapshot of snapshots) {
    const prior = paths.get(snapshot.path);
    if (prior !== undefined && !samePerformanceSetupSnapshot(prior, snapshot)) {
      throw new Error('INCONSISTENT_SNAPSHOT');
    }
    paths.set(snapshot.path, snapshot);
  }
  return Object.freeze([...paths.values()].sort((left, right) => compareStrings(left.path, right.path)));
}

function digestChange(change: PerformanceSetupChange): unknown {
  return change.operation === 'patchFile'
    ? { operation: change.operation, path: change.path, reason: change.reason, snapshot: change.snapshot, before: change.before, after: change.after }
    : { operation: change.operation, path: change.path, reason: change.reason, snapshot: change.snapshot, after: change.after };
}

function blocked(
  classification: PerformanceSetupPlanBlocked['classification'],
  reason: string,
  nextActions: readonly string[]
): PerformanceSetupPlanBlocked {
  return Object.freeze({ status: 'blocked' as const, classification, reason, nextActions: Object.freeze([...nextActions]) });
}

function consumeBlocked(
  classification: Extract<ConsumePerformanceSetupPlanResult, { readonly status: 'blocked' }>['classification'],
  reason: string,
  nextActions: readonly string[]
): Extract<ConsumePerformanceSetupPlanResult, { readonly status: 'blocked' }> {
  return Object.freeze({ status: 'blocked' as const, classification, reason, nextActions: Object.freeze([...nextActions]) });
}

function pruneExpiredPlans(now: number): void {
  for (const [token, stored] of pendingPlans) {
    if (!Number.isSafeInteger(now) || now >= stored.expiresAt) {
      pendingPlans.delete(token);
    }
  }
}

function trimTrailingNewlines(value: string): string {
  return value.replace(/(?:\r?\n)+$/, '');
}

function newlineFor(value: string): string {
  return value.includes('\r\n') ? '\r\n' : '\n';
}

function xmlAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value === 'object' && value !== null) {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort(compareStrings)) {
      result[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return result;
  }
  return value;
}

function deepFreeze<T>(value: T, visited = new WeakSet<object>()): T {
  if (typeof value !== 'object' || value === null || visited.has(value)) {
    return value;
  }
  visited.add(value);
  for (const nested of Object.values(value)) {
    deepFreeze(nested, visited);
  }
  return Object.freeze(value);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function safeErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'SETUP_PLAN_REJECTED';
}
