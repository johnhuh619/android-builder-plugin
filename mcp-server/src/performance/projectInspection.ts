import { join, resolve } from 'node:path';
import { parsePerformanceConfig } from './config.js';
import type { PerformanceConfig } from './types.js';
import {
  PERFORMANCE_BENCHMARK_MODULE,
  PERFORMANCE_SETUP_MARKER,
  inspectPerformanceGradle,
  inspectStaticGradleFile,
  literalGradleProperty,
  readPerformancePathText,
  snapshotPerformancePath,
  type ExistingPerformancePathSnapshot,
  type GradlePluginDeclaration,
  type InspectedGradleFile,
  type PerformancePathSnapshot,
  type StrictGradleInspection
} from '../project/performanceGradle.js';

const PERFORMANCE_CONFIG_PATH = join('.android-performance', 'config.json');
const BENCHMARK_PLUGIN_VERSION = '1.5.0-alpha07';

export type PerformanceProjectInspectionStatus =
  | 'recognized'
  | 'needs_setup'
  | 'unsupported'
  | 'ownership_conflict';

export type PerformanceConfigInspection =
  | { readonly state: 'missing'; readonly path: string; readonly snapshot: PerformancePathSnapshot }
  | {
      readonly state: 'valid';
      readonly path: string;
      readonly snapshot: ExistingPerformancePathSnapshot;
      readonly config: PerformanceConfig;
    }
  | { readonly state: 'invalid'; readonly path: string; readonly message: string };

export type BenchmarkSetupInspection =
  | { readonly state: 'absent' }
  | {
      readonly state: 'recognized';
      readonly ownership: 'plugin_owned' | 'recognized_external';
      readonly benchmarkModule: typeof PERFORMANCE_BENCHMARK_MODULE;
      readonly targetModule: string;
    }
  | { readonly state: 'partial'; readonly signals: readonly string[] }
  | { readonly state: 'user_owned'; readonly signals: readonly string[] };

export interface PerformanceProjectInspection {
  readonly status: PerformanceProjectInspectionStatus;
  readonly projectRoot: string;
  readonly configuration: PerformanceConfigInspection;
  readonly gradle: StrictGradleInspection;
  readonly setup: BenchmarkSetupInspection;
  readonly lintTask: string | null;
  readonly nextActions: readonly string[];
}

export function inspectPerformanceProject(input: { readonly cwd: string }): PerformanceProjectInspection {
  const projectRoot = resolve(input.cwd);
  const configuration = inspectConfiguration(projectRoot);
  const targetModule = configuration.state === 'valid' ? configuration.config.target.module : undefined;
  const gradle = inspectPerformanceGradle({ cwd: projectRoot, ...(targetModule === undefined ? {} : { targetModule }) });

  if (gradle.state === 'rejected') {
    return freezeInspection({
      status: 'unsupported',
      projectRoot,
      configuration,
      gradle,
      setup: { state: 'absent' },
      lintTask: null,
      nextActions: manualRoute(gradle.message)
    });
  }

  if (configuration.state === 'invalid') {
    return freezeInspection({
      status: 'unsupported',
      projectRoot: gradle.projectRoot.path,
      configuration,
      gradle,
      setup: { state: 'absent' },
      lintTask: null,
      nextActions: manualRoute(configuration.message)
    });
  }

  const setup = inspectBenchmarkSetup(gradle);
  const lintTask = configuration.state === 'valid' ? lintTaskFor(gradle.target.projectPath, configuration.config.target.variant) : null;

  if (setup.state === 'partial' || setup.state === 'user_owned') {
    return freezeInspection({
      status: 'ownership_conflict',
      projectRoot: gradle.projectRoot.path,
      configuration,
      gradle,
      setup,
      lintTask,
      nextActions: [
        'Preserve the existing benchmark-related files and resolve their ownership manually before requesting a setup plan.'
      ]
    });
  }

  if (gradle.compatibility.state === 'unsupported') {
    return freezeInspection({
      status: 'unsupported',
      projectRoot: gradle.projectRoot.path,
      configuration,
      gradle,
      setup,
      lintTask,
      nextActions: manualRoute(gradle.compatibility.reason)
    });
  }

  if (setup.state === 'recognized' && configuration.state === 'valid') {
    return freezeInspection({
      status: 'recognized',
      projectRoot: gradle.projectRoot.path,
      configuration,
      gradle,
      setup,
      lintTask,
      nextActions: []
    });
  }

  if (setup.state === 'recognized') {
    return freezeInspection({
      status: 'needs_setup',
      projectRoot: gradle.projectRoot.path,
      configuration,
      gradle,
      setup,
      lintTask,
      nextActions: [
        'The benchmark chain is recognized, but the versioned .android-performance/config.json is missing; review a configuration-only plan before writing it.'
      ]
    });
  }

  return freezeInspection({
    status: 'needs_setup',
    projectRoot: gradle.projectRoot.path,
    configuration,
    gradle,
    setup,
    lintTask,
    nextActions: [
      'Review the exact fixture-proven Gradle 9.1.0 / AGP 9.0.1 / JDK 17 setup plan before any source changes are made.'
    ]
  });
}

function inspectConfiguration(projectRoot: string): PerformanceConfigInspection {
  const path = join(projectRoot, PERFORMANCE_CONFIG_PATH);
  try {
    const read = readPerformancePathText(projectRoot, path);
    if (!read.snapshot.exists || read.text === null) {
      return Object.freeze({ state: 'missing' as const, path, snapshot: read.snapshot });
    }
    let input: unknown;
    try {
      input = JSON.parse(read.text) as unknown;
    } catch (error: unknown) {
      return Object.freeze({
        state: 'invalid' as const,
        path,
        message: `Invalid JSON in ${path}: ${errorMessage(error)}`
      });
    }
    const parsed = parsePerformanceConfig(input);
    if (!parsed.ok) {
      return Object.freeze({ state: 'invalid' as const, path, message: parsed.stderrTail });
    }
    return Object.freeze({
      state: 'valid' as const,
      path,
      snapshot: read.snapshot,
      config: parsed.config
    });
  } catch (error: unknown) {
    return Object.freeze({ state: 'invalid' as const, path, message: errorMessage(error) });
  }
}

function inspectBenchmarkSetup(gradle: Extract<StrictGradleInspection, { state: 'accepted' }>): BenchmarkSetupInspection {
  const included = gradle.includedModules.includes(PERFORMANCE_BENCHMARK_MODULE);
  const baseSignals = setupSignalsWithoutBenchmark(gradle, included);
  const configuredDirectory = gradle.moduleDirectories.find(
    (module) => module.projectPath === PERFORMANCE_BENCHMARK_MODULE
  )?.directory;
  const defaultDirectory = gradle.snapshots.find(
    (snapshot) => snapshot.path === join(gradle.projectRoot.path, 'performance-benchmark')
  );
  const directory = configuredDirectory ?? defaultDirectory ?? snapshotPerformancePath(
    gradle.projectRoot.path,
    join(gradle.projectRoot.path, 'performance-benchmark')
  );

  if (!included && !directory.exists) {
    return baseSignals.length === 0
      ? Object.freeze({ state: 'absent' as const })
      : Object.freeze({ state: 'partial' as const, signals: freezeStrings(baseSignals) });
  }

  if (!directory.exists || directory.kind !== 'directory') {
    return Object.freeze({
      state: included || baseSignals.length > 0 ? 'partial' as const : 'user_owned' as const,
      signals: freezeStrings([...baseSignals, 'benchmark module path'])
    });
  }

  const build = inspectBenchmarkBuild(gradle.projectRoot.path, directory.path);
  if (build === null) {
    return Object.freeze({
      state: included || baseSignals.length > 0 ? 'partial' as const : 'user_owned' as const,
      signals: freezeStrings([...baseSignals, 'benchmark module'])
    });
  }

  const signals = [...baseSignals, ...benchmarkSetupSignals(gradle, build)];
  const complete = isCompleteSetup(gradle, included, build);
  if (complete) {
    return Object.freeze({
      state: 'recognized' as const,
      ownership: hasOwnershipMarker(build.source) ? 'plugin_owned' as const : 'recognized_external' as const,
      benchmarkModule: PERFORMANCE_BENCHMARK_MODULE,
      targetModule: gradle.target.projectPath
    });
  }

  const marker = hasOwnershipMarker(build.source);
  return Object.freeze({
    state: marker || included || baseSignals.length > 0 ? 'partial' as const : 'user_owned' as const,
    signals: freezeStrings(signals.length > 0 ? signals : ['benchmark module'])
  });
}

function inspectBenchmarkBuild(projectRoot: string, directory: string): InspectedGradleFile | null {
  const paths = ['build.gradle.kts', 'build.gradle'].map((name) => join(directory, name));
  try {
    const snapshots = paths.map((path) => readPerformancePathText(projectRoot, path));
    const existing = snapshots.filter(
      (snapshot): snapshot is { readonly snapshot: ExistingPerformancePathSnapshot; readonly text: string } =>
        snapshot.snapshot.exists && snapshot.snapshot.kind === 'file' && snapshot.text !== null
    );
    if (existing.length !== 1) {
      return null;
    }
    return inspectStaticGradleFile(projectRoot, existing[0]!.snapshot.path);
  } catch {
    return null;
  }
}

function setupSignalsWithoutBenchmark(
  gradle: Extract<StrictGradleInspection, { state: 'accepted' }>,
  included: boolean
): string[] {
  const signals: string[] = [];
  if (included) {
    signals.push('settings include');
  }
  if (hasPlugin(gradle.target.build.plugins, 'androidx.baselineprofile')) {
    signals.push('target Baseline Profile plugin');
  }
  if (hasPluginWithVersion(gradle.rootBuild.plugins, 'com.android.test', BENCHMARK_PLUGIN_VERSION)) {
    signals.push('root com.android.test plugin');
  }
  if (hasPluginWithVersion(gradle.rootBuild.plugins, 'androidx.baselineprofile', BENCHMARK_PLUGIN_VERSION)) {
    signals.push('root Baseline Profile plugin');
  }
  if (
    gradle.target.build.dependencies.some(
      (dependency) => dependency.configuration === 'baselineProfile' && dependency.projectPath === PERFORMANCE_BENCHMARK_MODULE
    )
  ) {
    signals.push('baselineProfile project dependency');
  }
  if (hasOwnershipMarker(gradle.settings.source) || hasOwnershipMarker(gradle.rootBuild.source) || hasOwnershipMarker(gradle.target.build.source)) {
    signals.push('plugin ownership marker');
  }
  return signals;
}

function benchmarkSetupSignals(
  _gradle: Extract<StrictGradleInspection, { state: 'accepted' }>,
  benchmark: InspectedGradleFile
): string[] {
  const signals: string[] = [];
  if (hasPlugin(benchmark.plugins, 'com.android.test')) {
    signals.push('com.android.test');
  }
  if (hasPlugin(benchmark.plugins, 'androidx.baselineprofile')) {
    signals.push('benchmark Baseline Profile plugin');
  }
  if (literalGradleProperty(benchmark, 'android', 'targetProjectPath') !== null) {
    signals.push('literal targetProjectPath');
  }
  if (hasOwnershipMarker(benchmark.source)) {
    signals.push('plugin ownership marker');
  }
  return signals;
}

function isCompleteSetup(
  gradle: Extract<StrictGradleInspection, { state: 'accepted' }>,
  included: boolean,
  benchmark: InspectedGradleFile
): boolean {
  return (
    included &&
    hasPlugin(benchmark.plugins, 'com.android.test') &&
    hasPlugin(benchmark.plugins, 'androidx.baselineprofile') &&
    hasPluginWithVersion(gradle.rootBuild.plugins, 'com.android.test', BENCHMARK_PLUGIN_VERSION) &&
    hasPluginWithVersion(gradle.rootBuild.plugins, 'androidx.baselineprofile', BENCHMARK_PLUGIN_VERSION) &&
    hasPlugin(gradle.target.build.plugins, 'com.android.application') &&
    hasPlugin(gradle.target.build.plugins, 'androidx.baselineprofile') &&
    literalGradleProperty(benchmark, 'android', 'targetProjectPath') === gradle.target.projectPath &&
    gradle.target.build.dependencies.some(
      (dependency) => dependency.configuration === 'baselineProfile' && dependency.projectPath === PERFORMANCE_BENCHMARK_MODULE
    )
  );
}

function hasPlugin(plugins: readonly GradlePluginDeclaration[], pluginId: string): boolean {
  return plugins.some(
    (plugin) =>
      plugin.id === pluginId ||
      (pluginId === 'com.android.application' && plugin.alias === 'libs.plugins.android.application')
  );
}

function hasPluginWithVersion(
  plugins: readonly GradlePluginDeclaration[],
  pluginId: string,
  version: string
): boolean {
  return plugins.some((plugin) => plugin.id === pluginId && plugin.version === version && plugin.applyFalse);
}

function hasOwnershipMarker(source: string): boolean {
  return source.split(/\r?\n/).some((line) => line.trim() === `// ${PERFORMANCE_SETUP_MARKER}`);
}

function lintTaskFor(module: string, variant: string): string {
  const suffix = variant.length === 0 ? '' : `${variant[0]!.toUpperCase()}${variant.slice(1)}`;
  return `${module}:lint${suffix}`;
}

function manualRoute(reason: string): readonly string[] {
  return [
    `${reason} Inspect the Gradle project manually; automatic setup is intentionally limited to the fixture-proven compatibility row.`
  ];
}

function freezeInspection(inspection: PerformanceProjectInspection): PerformanceProjectInspection {
  const setup = inspection.setup.state === 'partial' || inspection.setup.state === 'user_owned'
    ? Object.freeze({ ...inspection.setup, signals: freezeStrings(inspection.setup.signals) })
    : Object.freeze({ ...inspection.setup });
  return Object.freeze({ ...inspection, setup, nextActions: freezeStrings(inspection.nextActions) });
}

function freezeStrings(values: readonly string[]): readonly string[] {
  return Object.freeze([...values]);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
