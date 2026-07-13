export type PerformanceThermalState = 'NONE' | 'LIGHT';

export type PerformanceScenarioKind = 'startup' | 'journey';

export type PerformanceLaunchMode = 'cold' | 'warm';

export type PerformanceSwipeDirection = 'up' | 'down' | 'left' | 'right';

export type PerformanceSwipeDistance = 'short' | 'medium' | 'long';

export interface PerformanceTarget {
  readonly module: string;
  readonly variant: string;
  readonly applicationId: string;
  readonly launchActivity?: string;
}

export interface PerformanceDisplay {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly densityDpi?: number;
  readonly refreshRateHz?: number;
}

export interface PerformanceDevicePolicy {
  readonly requirePhysicalDevice: true;
  readonly minBatteryPercent: number;
  readonly allowChargingBelowMinimum: boolean;
  readonly requireUnlocked: true;
  readonly maximumThermalState: PerformanceThermalState;
  readonly display: PerformanceDisplay;
}

export interface UiSelector {
  readonly resourceId?: string;
  readonly contentDescription?: string;
  readonly text?: string;
  readonly className?: string;
}

export interface LaunchScenarioAction {
  readonly type: 'launch';
  readonly mode: PerformanceLaunchMode;
  readonly timeoutMs: number;
}

export interface WaitForIdleScenarioAction {
  readonly type: 'waitForIdle';
  readonly timeoutMs: number;
}

export interface TapScenarioAction {
  readonly type: 'tap';
  readonly selector: UiSelector;
}

export interface TypeTextScenarioAction {
  readonly type: 'typeText';
  readonly selector: UiSelector;
  readonly text: string;
}

export interface SwipeScenarioAction {
  readonly type: 'swipe';
  readonly selector: UiSelector;
  readonly direction: PerformanceSwipeDirection;
  readonly distance: PerformanceSwipeDistance;
  readonly durationMs?: number;
}

export type ScenarioAction =
  | LaunchScenarioAction
  | WaitForIdleScenarioAction
  | TapScenarioAction
  | TypeTextScenarioAction
  | SwipeScenarioAction;

export interface PerformancePerfettoCapture {
  readonly durationMs: number;
  readonly categories: readonly string[];
}

export interface PerformanceScenario {
  readonly id: string;
  readonly kind: PerformanceScenarioKind;
  readonly actions: readonly ScenarioAction[];
  readonly capturePerfetto?: PerformancePerfettoCapture;
}

export interface PerformanceMetricThreshold {
  readonly maxRelativeRegression: number;
}

export interface PerformanceDeviceFingerprint {
  readonly buildFingerprint: string;
  readonly abi: string;
  readonly sdkInt: number;
  readonly display: PerformanceDisplay;
}

export interface PerformanceBaselineKey {
  readonly target: Pick<PerformanceTarget, 'module' | 'variant'>;
  readonly scenarioId: string;
  readonly device: PerformanceDeviceFingerprint;
  readonly metricNames: readonly string[];
}

export interface PerformanceBaseline {
  readonly key: PerformanceBaselineKey;
  readonly metrics: Readonly<Record<string, number>>;
}

export interface PerformanceConfig {
  readonly schemaVersion: 1;
  readonly target: PerformanceTarget;
  readonly devicePolicy: PerformanceDevicePolicy;
  readonly scenarios: readonly PerformanceScenario[];
  readonly thresholds: Readonly<Record<string, PerformanceMetricThreshold>>;
  readonly baselines: Readonly<Record<string, PerformanceBaseline>>;
}

export type PerformanceTerminalStatus = 'passed' | 'regressed' | 'inconclusive' | 'blocked' | 'failed';

export type PerformanceMetricComparisonStatus =
  | 'passed'
  | 'regressed'
  | 'missing'
  | 'unstable'
  | 'invalid'
  | 'notCompared';

export interface PerformanceMetricComparison {
  readonly name: string;
  readonly measurement: number | null;
  readonly baseline: number | null;
  readonly threshold: number | null;
  readonly relativeChange: number | null;
  readonly status: PerformanceMetricComparisonStatus;
}

export interface MissingPerformanceBaseline {
  readonly state: 'missing';
  readonly expectedKeyId: string;
}

export interface CompatiblePerformanceBaseline {
  readonly state: 'compatible';
  readonly expectedKeyId: string;
  readonly actualKeyId: string;
}

export interface IncompatiblePerformanceBaseline {
  readonly state: 'incompatible';
  readonly expectedKeyId: string;
  readonly actualKeyId: string;
}

export type PerformanceBaselineComparison =
  | MissingPerformanceBaseline
  | CompatiblePerformanceBaseline
  | IncompatiblePerformanceBaseline;

export interface CompareMeasurementsInput {
  readonly baselineKey: PerformanceBaselineKey;
  readonly baselines: Readonly<Record<string, PerformanceBaseline>>;
  readonly measurements: Readonly<Record<string, number | undefined>>;
  readonly thresholds: Readonly<Record<string, PerformanceMetricThreshold>>;
  readonly unstableMetricNames?: readonly string[];
}

export interface MeasurementComparison {
  readonly status: Exclude<PerformanceTerminalStatus, 'failed'>;
  readonly baseline: PerformanceBaselineComparison;
  readonly metrics: readonly PerformanceMetricComparison[];
  readonly nextActions: readonly string[];
}
