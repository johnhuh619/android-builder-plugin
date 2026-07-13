import { adb, parseAdbDevices, type AdbDevice } from '../android/adb.js';
import type { CommandOptions, CommandResult } from '../shared/command.js';
import { fail, ok, type Failure, type Success } from '../shared/result.js';
import type {
  PerformanceDeviceFingerprint,
  PerformanceDevicePolicy,
  PerformanceDisplay,
  PerformanceThermalState
} from './types.js';

const DEVICE_PROBE_TIMEOUT_MS = 10_000;
const DEVICE_PROBE_MAX_OUTPUT_BYTES = 128 * 1024;

export type DeviceThermalState =
  | 'NONE'
  | 'LIGHT'
  | 'MODERATE'
  | 'SEVERE'
  | 'CRITICAL'
  | 'EMERGENCY'
  | 'SHUTDOWN';

export interface DeviceSnapshot {
  readonly deviceId: string;
  readonly state: string;
  readonly isEmulator: boolean;
  readonly fingerprint: PerformanceDeviceFingerprint;
  readonly batteryPercent: number;
  readonly charging: boolean;
  readonly locked: boolean;
  readonly thermalState: DeviceThermalState;
}

export interface DeviceProperties {
  readonly buildFingerprint: string;
  readonly abi: string;
  readonly sdkInt: number;
  readonly isEmulator: boolean;
}

export interface DeviceBatteryState {
  readonly batteryPercent: number;
  readonly charging: boolean;
}

export interface DeviceDisplaySize {
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface DeviceSnapshotParsers {
  readonly properties: (stdout: string) => DeviceProperties | null;
  readonly battery: (stdout: string) => DeviceBatteryState | null;
  readonly locked: (stdout: string) => boolean | null;
  readonly thermalState: (stdout: string) => DeviceThermalState | null;
  readonly densityDpi: (stdout: string) => number | null;
  readonly displaySize: (stdout: string) => DeviceDisplaySize | null;
  readonly refreshRateHz: (stdout: string) => number | null;
}

export interface DeviceQualificationDependencies {
  readonly listDevices: (options?: CommandOptions) => Promise<readonly AdbDevice[] | Failure>;
  readonly adb: (args: string[], options?: CommandOptions) => Promise<CommandResult>;
  readonly parsers?: Partial<DeviceSnapshotParsers>;
}

export interface CollectDeviceSnapshotInput {
  readonly deviceId: string;
}

export interface QualifyDeviceInput {
  readonly deviceId?: string;
  readonly policy: PerformanceDevicePolicy;
  readonly expectedFingerprint?: PerformanceDeviceFingerprint;
}

export type DeviceQualificationViolationCode =
  | 'missingDeviceId'
  | 'deviceNotFound'
  | 'emulator'
  | 'deviceNotReady'
  | 'locked'
  | 'battery'
  | 'thermal'
  | 'displayWidth'
  | 'displayHeight'
  | 'displayDensity'
  | 'displayRefreshRate'
  | 'buildFingerprint'
  | 'abi'
  | 'sdkInt';

export interface DeviceQualificationViolation {
  readonly code: DeviceQualificationViolationCode;
  readonly message: string;
}

export interface DeviceQualification {
  readonly status: 'qualified' | 'blocked';
  readonly snapshot: DeviceSnapshot | null;
  readonly violations: readonly DeviceQualificationViolation[];
  readonly nextActions: readonly string[];
}

export type DeviceQualificationFailureKind = 'input' | 'command' | 'parse';

export interface DeviceSnapshotCollectionFailure extends Failure {
  readonly failureKind: DeviceQualificationFailureKind;
}

export interface FailedDeviceQualification {
  readonly status: 'failed';
  readonly snapshot: null;
  readonly violations: readonly DeviceQualificationViolation[];
  readonly failureKind: DeviceQualificationFailureKind;
  readonly failure: Failure;
  readonly nextActions: readonly string[];
}

export type CollectDeviceSnapshotResult = Success<{ snapshot: DeviceSnapshot }> | DeviceSnapshotCollectionFailure;

export type QualifyDeviceResult = DeviceQualification | FailedDeviceQualification;

const DEFAULT_PARSERS: DeviceSnapshotParsers = {
  properties: parseDeviceProperties,
  battery: parseBatteryState,
  locked: parseLockedState,
  thermalState: parseThermalState,
  densityDpi: parseDensityDpi,
  displaySize: parseDisplaySize,
  refreshRateHz: parseRefreshRateHz
};

function defaultDependencies(): DeviceQualificationDependencies {
  return {
    listDevices: async (options) => {
      const result = await adb(['devices', '-l'], options);
      return result.ok ? parseAdbDevices(result.stdout) : result;
    },
    adb: (args, options) => adb(args, options)
  };
}

function probeOptions(): CommandOptions {
  return {
    timeoutMs: DEVICE_PROBE_TIMEOUT_MS,
    maxOutputBytes: DEVICE_PROBE_MAX_OUTPUT_BYTES,
    classificationOnFailure: 'COMMAND_FAILED'
  };
}

function isFailure(value: readonly AdbDevice[] | Failure): value is Failure {
  return !Array.isArray(value);
}

function isExplicitDeviceId(value: string | undefined): value is string {
  return value !== undefined && value.trim().length > 0 && value === value.trim();
}

function blocked(
  snapshot: DeviceSnapshot | null,
  violations: readonly DeviceQualificationViolation[]
): DeviceQualification {
  const copiedViolations = violations.map((violation) => Object.freeze({ ...violation }));
  return Object.freeze({
    status: 'blocked' as const,
    snapshot,
    violations: Object.freeze(copiedViolations),
    nextActions: Object.freeze([
      'Resolve the selected device qualification issues before collecting a quantitative performance measurement.'
    ])
  });
}

function qualified(snapshot: DeviceSnapshot): DeviceQualification {
  return Object.freeze({
    status: 'qualified' as const,
    snapshot,
    violations: Object.freeze([]),
    nextActions: Object.freeze([])
  });
}

function failedQualification(
  failureKind: DeviceQualificationFailureKind,
  failure: Failure
): FailedDeviceQualification {
  return Object.freeze({
    status: 'failed' as const,
    snapshot: null,
    violations: Object.freeze([]),
    failureKind,
    failure,
    nextActions: Object.freeze([...failure.nextActions])
  });
}

function collectionFailure(
  failureKind: DeviceQualificationFailureKind,
  failure: Failure
): DeviceSnapshotCollectionFailure {
  return Object.freeze({ ...failure, failureKind });
}

function violation(code: DeviceQualificationViolationCode, message: string): DeviceQualificationViolation {
  return { code, message };
}

export async function qualifyDevice(
  input: QualifyDeviceInput,
  dependencies: DeviceQualificationDependencies = defaultDependencies()
): Promise<QualifyDeviceResult> {
  if (!isExplicitDeviceId(input.deviceId)) {
    return blocked(null, [
      violation('missingDeviceId', 'A quantitative performance measurement requires one explicitly supplied physical device ID.')
    ]);
  }

  const discovered = await dependencies.listDevices(probeOptions());
  if (isFailure(discovered)) {
    return failedQualification('command', discovered);
  }

  const selected = discovered.filter((device) => device.id === input.deviceId);
  if (selected.length !== 1) {
    return blocked(null, [
      violation('deviceNotFound', `The explicitly selected device is not available exactly once: ${input.deviceId}`)
    ]);
  }

  const device = selected[0]!;
  if (device.isEmulator || device.id.startsWith('emulator-')) {
    return blocked(null, [
      violation('emulator', 'Emulator devices are not eligible for quantitative performance measurements.')
    ]);
  }
  if (device.state !== 'device') {
    return blocked(null, [
      violation('deviceNotReady', `The selected device must be ready (state=device), received state=${device.state || 'unknown'}.`)
    ]);
  }

  const collected = await collectDeviceSnapshot({ deviceId: input.deviceId }, dependencies);
  if (!collected.ok) {
    return failedQualification(collected.failureKind, collected);
  }

  return qualifyDeviceSnapshot(
    Object.freeze({ ...collected.snapshot, state: device.state, isEmulator: collected.snapshot.isEmulator || device.isEmulator }),
    input.policy,
    input.expectedFingerprint
  );
}

export async function collectDeviceSnapshot(
  input: CollectDeviceSnapshotInput,
  dependencies: DeviceQualificationDependencies = defaultDependencies()
): Promise<CollectDeviceSnapshotResult> {
  if (!isExplicitDeviceId(input.deviceId)) {
    return inputFailure('collect performance device snapshot', '', 'deviceId must be a nonblank explicit device ID.');
  }

  const outputs: Array<{ readonly name: string; readonly stdout: string }> = [];
  const commands: ReadonlyArray<readonly [string, string[]]> = [
    ['getprop', ['-s', input.deviceId, 'shell', 'getprop']],
    ['battery', ['-s', input.deviceId, 'shell', 'dumpsys', 'battery']],
    ['window', ['-s', input.deviceId, 'shell', 'dumpsys', 'window']],
    ['thermalservice', ['-s', input.deviceId, 'shell', 'dumpsys', 'thermalservice']],
    ['density', ['-s', input.deviceId, 'shell', 'wm', 'density']],
    ['size', ['-s', input.deviceId, 'shell', 'wm', 'size']],
    ['display', ['-s', input.deviceId, 'shell', 'dumpsys', 'display']]
  ];

  for (const [name, args] of commands) {
    const result = await dependencies.adb([...args], probeOptions());
    if (!result.ok) {
      return collectionFailure('command', result);
    }
    outputs.push({ name, stdout: result.stdout });
  }

  const outputByName = new Map(outputs.map(({ name, stdout }) => [name, stdout]));
  const parsers: DeviceSnapshotParsers = { ...DEFAULT_PARSERS, ...dependencies.parsers };
  const properties = parsers.properties(outputByName.get('getprop')!);
  if (!properties) {
    return parseFailure(`adb -s ${input.deviceId} shell getprop`, outputByName.get('getprop')!, 'Unable to parse device build properties.');
  }
  const battery = parsers.battery(outputByName.get('battery')!);
  if (!battery) {
    return parseFailure(`adb -s ${input.deviceId} shell dumpsys battery`, outputByName.get('battery')!, 'Unable to parse device battery state.');
  }
  const locked = parsers.locked(outputByName.get('window')!);
  if (locked === null) {
    return parseFailure(`adb -s ${input.deviceId} shell dumpsys window`, outputByName.get('window')!, 'Unable to parse device lock state.');
  }
  const thermalState = parsers.thermalState(outputByName.get('thermalservice')!);
  if (!thermalState) {
    return parseFailure(
      `adb -s ${input.deviceId} shell dumpsys thermalservice`,
      outputByName.get('thermalservice')!,
      'Unable to parse device thermal state.'
    );
  }
  const densityDpi = parsers.densityDpi(outputByName.get('density')!);
  if (densityDpi === null) {
    return parseFailure(`adb -s ${input.deviceId} shell wm density`, outputByName.get('density')!, 'Unable to parse device display density.');
  }
  const displaySize = parsers.displaySize(outputByName.get('size')!);
  if (!displaySize) {
    return parseFailure(`adb -s ${input.deviceId} shell wm size`, outputByName.get('size')!, 'Unable to parse device display size.');
  }
  const refreshRateHz = parsers.refreshRateHz(outputByName.get('display')!);
  if (refreshRateHz === null) {
    return parseFailure(
      `adb -s ${input.deviceId} shell dumpsys display`,
      outputByName.get('display')!,
      'Unable to parse device display refresh rate.'
    );
  }

  const display: PerformanceDisplay = {
    widthPx: displaySize.widthPx,
    heightPx: displaySize.heightPx,
    densityDpi,
    refreshRateHz
  };
  const fingerprint: PerformanceDeviceFingerprint = Object.freeze({
    buildFingerprint: properties.buildFingerprint,
    abi: properties.abi,
    sdkInt: properties.sdkInt,
    display: Object.freeze(display)
  });
  const snapshot: DeviceSnapshot = Object.freeze({
    deviceId: input.deviceId,
    state: 'device',
    isEmulator: properties.isEmulator || input.deviceId.startsWith('emulator-'),
    fingerprint,
    batteryPercent: battery.batteryPercent,
    charging: battery.charging,
    locked,
    thermalState
  });

  return ok({ snapshot });
}

export function qualifyDeviceSnapshot(
  snapshot: DeviceSnapshot,
  policy: PerformanceDevicePolicy,
  expectedFingerprint?: PerformanceDeviceFingerprint
): DeviceQualification {
  const violations: DeviceQualificationViolation[] = [];

  if (snapshot.isEmulator || snapshot.deviceId.startsWith('emulator-')) {
    violations.push(violation('emulator', 'Emulator devices are not eligible for quantitative performance measurements.'));
  }
  if (snapshot.state !== 'device') {
    violations.push(
      violation('deviceNotReady', `The selected device must be ready (state=device), received state=${snapshot.state || 'unknown'}.`)
    );
  }
  if (snapshot.locked) {
    violations.push(violation('locked', 'Unlock the selected device before collecting a quantitative performance measurement.'));
  }
  if (snapshot.batteryPercent < policy.minBatteryPercent && !(snapshot.charging && policy.allowChargingBelowMinimum)) {
    violations.push(
      violation(
        'battery',
        `Battery level ${snapshot.batteryPercent}% is below the required ${policy.minBatteryPercent}% and charging is not permitted.`
      )
    );
  }
  if (thermalRank(snapshot.thermalState) > thermalRank(policy.maximumThermalState)) {
    violations.push(
      violation(
        'thermal',
        `Thermal state ${snapshot.thermalState} exceeds the configured maximum ${policy.maximumThermalState}.`
      )
    );
  }

  appendDisplayPolicyViolations(violations, snapshot.fingerprint.display, policy.display);
  if (expectedFingerprint) {
    appendFingerprintViolations(violations, snapshot.fingerprint, expectedFingerprint);
  }

  return violations.length > 0 ? blocked(snapshot, violations) : qualified(snapshot);
}

function appendDisplayPolicyViolations(
  violations: DeviceQualificationViolation[],
  actual: PerformanceDisplay,
  expected: PerformanceDisplay
): void {
  if (actual.widthPx !== expected.widthPx) {
    violations.push(violation('displayWidth', `Display width ${actual.widthPx}px does not match the required ${expected.widthPx}px.`));
  }
  if (actual.heightPx !== expected.heightPx) {
    violations.push(violation('displayHeight', `Display height ${actual.heightPx}px does not match the required ${expected.heightPx}px.`));
  }
  if (expected.densityDpi !== undefined && actual.densityDpi !== expected.densityDpi) {
    violations.push(
      violation('displayDensity', `Display density ${actual.densityDpi ?? 'unknown'}dpi does not match the required ${expected.densityDpi}dpi.`)
    );
  }
  if (expected.refreshRateHz !== undefined && actual.refreshRateHz !== expected.refreshRateHz) {
    violations.push(
      violation(
        'displayRefreshRate',
        `Display refresh rate ${actual.refreshRateHz ?? 'unknown'}Hz does not match the required ${expected.refreshRateHz}Hz.`
      )
    );
  }
}

function appendFingerprintViolations(
  violations: DeviceQualificationViolation[],
  actual: PerformanceDeviceFingerprint,
  expected: PerformanceDeviceFingerprint
): void {
  if (actual.buildFingerprint !== expected.buildFingerprint) {
    violations.push(violation('buildFingerprint', 'The selected device build fingerprint does not match the reviewed baseline.'));
  }
  if (actual.abi !== expected.abi) {
    violations.push(violation('abi', 'The selected device ABI does not match the reviewed baseline.'));
  }
  if (actual.sdkInt !== expected.sdkInt) {
    violations.push(violation('sdkInt', 'The selected device SDK level does not match the reviewed baseline.'));
  }
  appendFingerprintDisplayViolations(violations, actual.display, expected.display);
}

function appendFingerprintDisplayViolations(
  violations: DeviceQualificationViolation[],
  actual: PerformanceDisplay,
  expected: PerformanceDisplay
): void {
  if (actual.widthPx !== expected.widthPx) {
    violations.push(violation('displayWidth', 'The selected device display width does not match the reviewed baseline.'));
  }
  if (actual.heightPx !== expected.heightPx) {
    violations.push(violation('displayHeight', 'The selected device display height does not match the reviewed baseline.'));
  }
  if (actual.densityDpi !== expected.densityDpi) {
    violations.push(violation('displayDensity', 'The selected device display density does not match the reviewed baseline.'));
  }
  if (actual.refreshRateHz !== expected.refreshRateHz) {
    violations.push(violation('displayRefreshRate', 'The selected device refresh rate does not match the reviewed baseline.'));
  }
}

function thermalRank(state: DeviceThermalState | PerformanceThermalState): number {
  switch (state) {
    case 'NONE':
      return 0;
    case 'LIGHT':
      return 1;
    case 'MODERATE':
      return 2;
    case 'SEVERE':
      return 3;
    case 'CRITICAL':
      return 4;
    case 'EMERGENCY':
      return 5;
    case 'SHUTDOWN':
      return 6;
  }
}

function inputFailure(command: string, stdout: string, message: string): DeviceSnapshotCollectionFailure {
  return collectionFailure(
    'input',
    fail('COMMAND_FAILED', command, null, stdout, message, [
      'Provide one explicit nonblank physical-device ID and retry device qualification.'
    ])
  );
}

function parseFailure(command: string, stdout: string, message: string): DeviceSnapshotCollectionFailure {
  return collectionFailure(
    'parse',
    fail('COMMAND_FAILED', command, null, stdout, message, [
      'Reconnect the selected physical device and retry device qualification.'
    ])
  );
}

export function parseDeviceProperties(stdout: string): DeviceProperties | null {
  const values = new Map<string, string>();

  for (const line of stdout.split(/\r?\n/)) {
    const bracketed = line.match(/^\s*\[([^\]]+)\]:\s*\[(.*)\]\s*$/);
    const equals = line.match(/^\s*([^=\s]+)\s*=\s*(.*)\s*$/);
    const match = bracketed ?? equals;
    if (match) {
      values.set(match[1]!.trim(), match[2]!.trim());
    }
  }

  const buildFingerprint = nonBlank(values.get('ro.build.fingerprint'));
  const abi = nonBlank(values.get('ro.product.cpu.abi'));
  const sdkInt = positiveInteger(values.get('ro.build.version.sdk'));
  if (!buildFingerprint || !abi || sdkInt === null) {
    return null;
  }

  return {
    buildFingerprint,
    abi,
    sdkInt,
    isEmulator: truthyProperty(values.get('ro.kernel.qemu')) || truthyProperty(values.get('ro.boot.qemu'))
  };
}

export function parseBatteryState(stdout: string): DeviceBatteryState | null {
  const level = capturePositiveOrZeroInteger(stdout, /^\s*level:\s*(\d+)\s*$/im);
  if (level === null || level > 100) {
    return null;
  }

  const powered = /(?:^|\n)\s*(?:AC|USB|Wireless|Dock) powered:\s*true\s*$/im.test(stdout);
  const status = capturePositiveOrZeroInteger(stdout, /^\s*status:\s*(\d+)\s*$/im);
  return { batteryPercent: level, charging: powered || status === 2 || status === 5 };
}

export function parseLockedState(stdout: string): boolean | null {
  const keyguardValues = booleanPropertyValues(stdout, [
    'mShowingLockscreen',
    'isStatusBarKeyguard',
    'mKeyguardShowing',
    'isKeyguardShowing'
  ]);
  const dreamValues = booleanPropertyValues(stdout, ['mDreamingLockscreen', 'mShowingDream', 'mAodShowing']);
  const allValues = [...keyguardValues, ...dreamValues];

  if (allValues.includes(true)) {
    return true;
  }
  return keyguardValues.includes(false) ? false : null;
}

export function parseThermalState(stdout: string): DeviceThermalState | null {
  const states: DeviceThermalState[] = [];
  for (const match of stdout.matchAll(/(?:mStatus|thermal\s+status)\s*[:=]\s*(\d+)/gi)) {
    const state = thermalStateFromRank(Number(match[1]));
    if (!state) {
      return null;
    }
    states.push(state);
  }
  for (const match of stdout.matchAll(/(?:mStatus|thermal\s+status)\s*[:=]\s*([A-Za-z]+)/gi)) {
    const state = thermalStateFromName(match[1]!);
    if (!state) {
      return null;
    }
    states.push(state);
  }

  if (states.length === 0) {
    return null;
  }

  return states.reduce((mostSevere, state) => (thermalRank(state) > thermalRank(mostSevere) ? state : mostSevere));
}

export function parseDensityDpi(stdout: string): number | null {
  const matches = [...stdout.matchAll(/(?:Physical|Override) density:\s*(\d+)/gi)];
  const last = matches.at(-1);
  return last ? positiveInteger(last[1]) : null;
}

export function parseDisplaySize(stdout: string): DeviceDisplaySize | null {
  const matches = [...stdout.matchAll(/(?:Physical|Override) size:\s*(\d+)x(\d+)/gi)];
  const last = matches.at(-1);
  if (!last) {
    return null;
  }

  const widthPx = positiveInteger(last[1]);
  const heightPx = positiveInteger(last[2]);
  return widthPx === null || heightPx === null ? null : { widthPx, heightPx };
}

export function parseRefreshRateHz(stdout: string): number | null {
  const primaryBlocks = displayInfoBlocks(stdout).filter((block) => displayInfoNumber(block, 'displayId') === 0);
  if (primaryBlocks.length !== 1) {
    return null;
  }

  const primary = primaryBlocks[0]!;
  const overriddenRate = positiveFiniteNumber(displayInfoNumber(primary, 'refreshRateOverride'));
  if (overriddenRate !== null) {
    return overriddenRate;
  }
  const renderedRate = positiveFiniteNumber(displayInfoNumber(primary, 'renderFrameRate'));
  if (renderedRate !== null) {
    return renderedRate;
  }

  const modeId =
    positiveSafeInteger(displayInfoNumber(primary, 'mode')) ?? positiveSafeInteger(displayInfoNumber(primary, 'modeId'));
  if (modeId === null) {
    return null;
  }

  const supportedModes = bracketedDisplaySection(primary, 'supportedModes');
  if (supportedModes === null) {
    return null;
  }
  const activeModeRates = [...supportedModes.matchAll(/\{[^{}]*?\bid\s*=\s*(\d+)[^{}]*?\bfps\s*=\s*(\d+(?:\.\d+)?)/gi)]
    .filter((match) => Number(match[1]) === modeId)
    .map((match) => positiveFiniteNumber(Number(match[2])))
    .filter((value): value is number => value !== null);

  return activeModeRates.length === 1 ? activeModeRates[0]! : null;
}

function displayInfoBlocks(stdout: string): string[] {
  const markers = [...stdout.matchAll(/mDisplayInfo=DisplayInfo\{/g)];
  return markers.map((marker, index) => {
    const start = marker.index!;
    const end = markers[index + 1]?.index ?? stdout.length;
    return stdout.slice(start, end);
  });
}

function displayInfoNumber(block: string, name: string): number | null {
  const expression = new RegExp(`(?:^|[,\\s])${name}\\s*(?:=|:|\\s)\\s*(\\d+(?:\\.\\d+)?)\\b`, 'i');
  const match = block.match(expression);
  return match ? Number(match[1]) : null;
}

function bracketedDisplaySection(block: string, name: string): string | null {
  const marker = new RegExp(`\\b${name}\\b\\s*\\[`, 'i').exec(block);
  if (!marker || marker.index === undefined) {
    return null;
  }

  const start = block.indexOf('[', marker.index);
  let depth = 0;
  for (let index = start; index < block.length; index += 1) {
    const character = block[index];
    if (character === '[') {
      depth += 1;
    } else if (character === ']') {
      depth -= 1;
      if (depth === 0) {
        return block.slice(start + 1, index);
      }
    }
  }

  return null;
}

function positiveFiniteNumber(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value > 0 ? value : null;
}

function positiveSafeInteger(value: number | null): number | null {
  return value !== null && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function nonBlank(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function positiveInteger(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value.trim())) {
    return null;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function capturePositiveOrZeroInteger(stdout: string, expression: RegExp): number | null {
  const match = stdout.match(expression);
  if (!match || !/^\d+$/.test(match[1]!)) {
    return null;
  }

  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function truthyProperty(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true';
}

function booleanPropertyValues(stdout: string, names: readonly string[]): boolean[] {
  const values: boolean[] = [];
  for (const name of names) {
    const expression = new RegExp(`(?:^|\\n)\\s*${name}\\s*=\\s*(true|false)\\b`, 'gi');
    for (const match of stdout.matchAll(expression)) {
      values.push(match[1]!.toLowerCase() === 'true');
    }
  }
  return values;
}

function thermalStateFromRank(rank: number): DeviceThermalState | null {
  switch (rank) {
    case 0:
      return 'NONE';
    case 1:
      return 'LIGHT';
    case 2:
      return 'MODERATE';
    case 3:
      return 'SEVERE';
    case 4:
      return 'CRITICAL';
    case 5:
      return 'EMERGENCY';
    case 6:
      return 'SHUTDOWN';
    default:
      return null;
  }
}

function thermalStateFromName(name: string): DeviceThermalState | null {
  switch (name.toUpperCase()) {
    case 'NONE':
      return 'NONE';
    case 'LIGHT':
      return 'LIGHT';
    case 'MODERATE':
      return 'MODERATE';
    case 'SEVERE':
      return 'SEVERE';
    case 'CRITICAL':
      return 'CRITICAL';
    case 'EMERGENCY':
      return 'EMERGENCY';
    case 'SHUTDOWN':
      return 'SHUTDOWN';
    default:
      return null;
  }
}
