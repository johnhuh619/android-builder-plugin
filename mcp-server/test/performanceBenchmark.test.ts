import { describe, expect, it } from 'vitest';
import {
  buildBaselineProfileTask,
  buildMacrobenchmarkTask,
  parseBaselineProfileOutput,
  parseMacrobenchmarkOutput
} from '../src/performance/benchmark.js';
import { renderGeneratedMacrobenchmarkHarness } from '../src/performance/setupPlan.js';

describe('performance benchmark primitives', () => {
  it('builds only explicit Gradle tasks for the owned benchmark module and selected target variant', () => {
    expect(buildMacrobenchmarkTask({ cwd: '/tmp/project', deviceId: 'physical-1', scenarioId: 'cold-start' })).toEqual({
      file: './gradlew',
      args: [
        ':performance-benchmark:connectedReleaseAndroidTest',
        '-Pandroid.testInstrumentationRunnerArguments.androidbuildmcpScenarioId=cold-start',
        '-Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.enabledRules=Macrobenchmark'
      ],
      cwd: '/tmp/project',
      env: { ANDROID_SERIAL: 'physical-1' }
    });
    expect(buildBaselineProfileTask({ cwd: '/tmp/project', deviceId: 'physical-1', targetModule: ':app', variant: 'release', scenarioId: 'cold-start' })).toEqual({
      file: './gradlew',
      args: [
        ':app:generateReleaseBaselineProfile',
        '-Pandroid.testInstrumentationRunnerArguments.androidbuildmcpScenarioId=cold-start',
        '-Pandroid.testInstrumentationRunnerArguments.androidx.benchmark.enabledRules=BaselineProfile'
      ],
      cwd: '/tmp/project',
      env: { ANDROID_SERIAL: 'physical-1' }
    });
  });

  it('parses complete finite Macrobenchmark JSON without treating malformed or conflicting data as evidence', () => {
    expect(parseMacrobenchmarkOutput(JSON.stringify({ metrics: { startupMs: 123.4, frameMs: 16.7 } }))).toEqual({
      metrics: { frameMs: 16.7, startupMs: 123.4 },
      unstableMetricNames: []
    });
    expect(parseMacrobenchmarkOutput('{"metrics":{"startupMs":-1}}')).toBeNull();
    expect(parseMacrobenchmarkOutput('startupMs=123\nstartupMs=124')).toBeNull();
    expect(parseMacrobenchmarkOutput('no metrics here')).toBeNull();
    expect(parseMacrobenchmarkOutput(JSON.stringify({
      benchmarks: [{ metrics: { timeToInitialDisplayMs: { median: 123.4 } } }]
    }))).toEqual({ metrics: { timeToInitialDisplayMs: 123.4 }, unstableMetricNames: [] });
  });

  it('requires explicit Baseline Profile generation evidence instead of accepting a generic successful build', () => {
    expect(parseBaselineProfileOutput('Generated baseline profile at app/build/generated/baselineProfiles/release/baseline-prof.txt')).toEqual({
      generated: true,
      path: 'app/build/generated/baselineProfiles/release/baseline-prof.txt'
    });
    expect(parseBaselineProfileOutput('Baseline profile generated at file:///tmp/baseline-prof.txt')).toEqual({
      generated: true,
      path: 'file:///tmp/baseline-prof.txt'
    });
    expect(parseBaselineProfileOutput('BUILD SUCCESSFUL')).toEqual({ generated: false, path: null });
  });

  it('generates a Macrobenchmark/UI Automator harness that consumes the reviewed config asset', () => {
    const source = renderGeneratedMacrobenchmarkHarness();

    for (const fragment of [
      'import androidx.benchmark.macro.junit4.MacrobenchmarkRule;',
      'BaselineProfileRule',
      'measureRepeated',
      'CompilationMode.DEFAULT',
      'StartupMode.COLD',
      'baselineProfileRule.collect(',
      'StartupTimingMetric',
      'UiDevice',
      'androidbuildmcp-performance-config.json',
      'getJSONArray("scenarios")',
      'startActivityAndWait'
    ]) {
      expect(source).toContain(fragment);
    }
    expect(source).not.toContain('generatedConfigurationAssetIsReadable');
    expect(source).not.toContain('import androidx.benchmark.macro.MacrobenchmarkRule;');
  });
});
