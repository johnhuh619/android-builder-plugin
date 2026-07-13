import { describe, expect, it } from 'vitest';
import type { AdbDevice } from '../src/android/adb.js';
import type { CommandOptions, CommandResult } from '../src/shared/command.js';
import { fail, ok, type Failure } from '../src/shared/result.js';
import { baselineKeyId } from '../src/performance/config.js';
import {
  collectDeviceSnapshot,
  parseRefreshRateHz,
  parseThermalState,
  qualifyDevice,
  qualifyDeviceSnapshot,
  type DeviceQualificationDependencies,
  type DeviceSnapshot
} from '../src/performance/deviceQualification.js';
import type { PerformanceDeviceFingerprint, PerformanceDevicePolicy } from '../src/performance/types.js';

const DEVICE_ID = 'physical-serial-42';

function fingerprint(overrides: Partial<PerformanceDeviceFingerprint> = {}): PerformanceDeviceFingerprint {
  return {
    buildFingerprint: 'google/redfin/redfin:15/AP4A.250205.002/1234567:user/release-keys',
    abi: 'arm64-v8a',
    sdkInt: 35,
    display: {
      widthPx: 1080,
      heightPx: 2400,
      densityDpi: 420,
      refreshRateHz: 120
    },
    ...overrides
  };
}

function policy(overrides: Partial<PerformanceDevicePolicy> = {}): PerformanceDevicePolicy {
  return {
    requirePhysicalDevice: true,
    minBatteryPercent: 80,
    allowChargingBelowMinimum: true,
    requireUnlocked: true,
    maximumThermalState: 'LIGHT',
    display: fingerprint().display,
    ...overrides
  };
}

function snapshot(overrides: Partial<DeviceSnapshot> = {}): DeviceSnapshot {
  return {
    deviceId: DEVICE_ID,
    isEmulator: false,
    state: 'device',
    fingerprint: fingerprint(),
    batteryPercent: 80,
    charging: false,
    locked: false,
    thermalState: 'LIGHT',
    ...overrides
  };
}

function command(stdout: string): CommandResult {
  return ok({ command: 'adb fixture', exitCode: 0 as const, stdout, stderr: '' });
}

function defaultResponses(): CommandResult[] {
  return [
    command(
      [
        '[ro.build.fingerprint]: [google/redfin/redfin:15/AP4A.250205.002/1234567:user/release-keys]',
        '[ro.product.cpu.abi]: [arm64-v8a]',
        '[ro.build.version.sdk]: [35]',
        '[ro.kernel.qemu]: [0]'
      ].join('\n')
    ),
    command(['Current Battery Service state:', '  AC powered: false', '  USB powered: false', '  level: 80'].join('\n')),
    command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n'),
    command('Current temperatures from HAL:\n  Temperature{mValue=35.0, mType=0, mName=CPU, mStatus=1}\n'),
    command('Physical density: 420\n'),
    command('Physical size: 1080x2400\n'),
    command(
      [
        'Logical Display 0:',
        '  mDisplayInfo=DisplayInfo{"Built-in Screen", displayId 0, real 1080 x 2400, mode 2, renderFrameRate 0.0, refreshRateOverride 0.0, supportedModes [{id=1, width=1080, height=2400, fps=60.0}, {id=2, width=1080, height=2400, fps=120.0}]}',
        'Logical Display 1:',
        '  mDisplayInfo=DisplayInfo{"External", displayId 1, mode 3, supportedModes [{id=3, width=1920, height=1080, fps=75.0}]}'
      ].join('\n')
    )
  ];
}

interface Fixture {
  dependencies: DeviceQualificationDependencies;
  adbCalls: Array<{ args: string[]; options: CommandOptions | undefined }>;
  listCalls: CommandOptions[];
}

function fixture(
  options: {
    devices?: readonly AdbDevice[] | Failure;
    responses?: CommandResult[];
  } = {}
): Fixture {
  const adbCalls: Array<{ args: string[]; options: CommandOptions | undefined }> = [];
  const listCalls: CommandOptions[] = [];
  const responses = [...(options.responses ?? defaultResponses())];
  const devices =
    options.devices ??
    ([
      { id: DEVICE_ID, state: 'device', isEmulator: false, details: { model: 'Pixel_5' } }
    ] satisfies readonly AdbDevice[]);

  return {
    dependencies: {
      listDevices: async (commandOptions = {}) => {
        listCalls.push(commandOptions);
        return devices;
      },
      adb: async (args, commandOptions) => {
        adbCalls.push({ args, options: commandOptions });
        return responses.shift() ?? fail('COMMAND_FAILED', `adb ${args.join(' ')}`, null, '', 'unexpected command');
      }
    },
    adbCalls,
    listCalls
  };
}

describe('performance device qualification', () => {
  it('uses the active primary display mode instead of the first supported rate from another mode or display', () => {
    const output = [
      'Logical Display 0:',
      '  mDisplayInfo=DisplayInfo{"Built-in Screen", displayId 0, mode 2, renderFrameRate 0.0, refreshRateOverride 0.0, supportedModes [{id=1, width=1080, height=2400, fps=60.0}, {id=2, width=1080, height=2400, fps=120.0}]}',
      'Logical Display 1:',
      '  mDisplayInfo=DisplayInfo{"External", displayId 1, mode 3, supportedModes [{id=3, width=1920, height=1080, fps=75.0}]}'
    ].join('\n');

    expect(parseRefreshRateHz(output)).toBe(120);
  });

  it('rejects ambiguous display output rather than selecting an arbitrary supported refresh rate', () => {
    expect(
      parseRefreshRateHz(
        'mDisplayInfo=DisplayInfo{"Built-in Screen", displayId 0, supportedModes [{id=1, width=1080, height=2400, fps=60.0}, {id=2, width=1080, height=2400, fps=120.0}]}'
      )
    ).toBeNull();
  });

  it.each([
    ['numeric', 'mStatus=1', 'LIGHT'],
    ['textual', 'mStatus=CRITICAL', 'CRITICAL']
  ] as const)('parses supported %s thermal status values', (_kind, output, expected) => {
    expect(parseThermalState(output)).toBe(expected);
  });

  it('requires an explicit device ID before any discovery or command can select a device', async () => {
    const test = fixture({
      devices: [
        { id: 'physical-one', state: 'device', isEmulator: false, details: {} },
        { id: 'physical-two', state: 'device', isEmulator: false, details: {} }
      ]
    });

    const result = await qualifyDevice({ policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'blocked',
      snapshot: null,
      violations: [expect.objectContaining({ code: 'missingDeviceId' })]
    });
    expect(test.listCalls).toEqual([]);
    expect(test.adbCalls).toEqual([]);
  });

  it('rejects an explicitly selected emulator without collecting measurement state', async () => {
    const test = fixture({
      devices: [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]
    });

    const result = await qualifyDevice({ deviceId: 'emulator-5554', policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'blocked',
      snapshot: null,
      violations: [expect.objectContaining({ code: 'emulator' })]
    });
    expect(test.adbCalls).toEqual([]);
  });

  it('blocks an offline selected device before running any per-device command', async () => {
    const test = fixture({
      devices: [{ id: DEVICE_ID, state: 'offline', isEmulator: false, details: {} }]
    });

    const result = await qualifyDevice({ deviceId: DEVICE_ID, policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'blocked',
      snapshot: null,
      violations: [expect.objectContaining({ code: 'deviceNotReady' })]
    });
    expect(test.adbCalls).toEqual([]);
  });

  it('uses only explicit bounded adb -s commands and produces a serial-free fingerprint', async () => {
    const test = fixture();

    const result = await qualifyDevice({ deviceId: DEVICE_ID, policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'qualified',
      snapshot: {
        deviceId: DEVICE_ID,
        locked: false,
        batteryPercent: 80,
        charging: false,
        thermalState: 'LIGHT',
        fingerprint: fingerprint()
      }
    });
    expect(test.adbCalls.map((call) => call.args)).toEqual([
      ['-s', DEVICE_ID, 'shell', 'getprop'],
      ['-s', DEVICE_ID, 'shell', 'dumpsys', 'battery'],
      ['-s', DEVICE_ID, 'shell', 'dumpsys', 'window'],
      ['-s', DEVICE_ID, 'shell', 'dumpsys', 'thermalservice'],
      ['-s', DEVICE_ID, 'shell', 'wm', 'density'],
      ['-s', DEVICE_ID, 'shell', 'wm', 'size'],
      ['-s', DEVICE_ID, 'shell', 'dumpsys', 'display']
    ]);
    expect(test.adbCalls.every((call) => call.options?.timeoutMs === 10_000)).toBe(true);
    expect(test.adbCalls.every((call) => call.options?.maxOutputBytes === 128 * 1024)).toBe(true);

    if (result.status !== 'qualified') {
      throw new Error('expected qualification');
    }

    const serializedFingerprint = JSON.stringify(result.snapshot.fingerprint);
    expect(serializedFingerprint).not.toContain(DEVICE_ID);
    expect(
      baselineKeyId({
        target: { module: ':app', variant: 'release' },
        scenarioId: 'cold-start',
        device: result.snapshot.fingerprint,
        metricNames: ['startupMs']
      })
    ).toEqual(
      baselineKeyId({
        target: { module: ':app', variant: 'release' },
        scenarioId: 'cold-start',
        device: fingerprint(),
        metricNames: ['startupMs']
      })
    );
  });

  it('allows injected parsers to isolate command grammar from snapshot policy tests', async () => {
    const test = fixture({ responses: Array.from({ length: 7 }, () => command('opaque fixture')) });

    const result = await collectDeviceSnapshot(
      { deviceId: DEVICE_ID },
      {
        ...test.dependencies,
        parsers: {
          properties: () => ({ ...fingerprint(), isEmulator: false }),
          battery: () => ({ batteryPercent: 81, charging: true }),
          locked: () => false,
          thermalState: () => 'NONE',
          densityDpi: () => 420,
          displaySize: () => ({ widthPx: 1080, heightPx: 2400 }),
          refreshRateHz: () => 120
        }
      }
    );

    expect(result).toEqual({
      ok: true,
      snapshot: {
        deviceId: DEVICE_ID,
        isEmulator: false,
        state: 'device',
        fingerprint: fingerprint(),
        batteryPercent: 81,
        charging: true,
        locked: false,
        thermalState: 'NONE'
      }
    });
  });

  it('returns a failed command outcome instead of a policy block when device collection commands fail', async () => {
    const commandFailure = fail('COMMAND_TIMEOUT', `adb -s ${DEVICE_ID} shell getprop`, null, '', 'timed out');
    const test = fixture({ responses: [commandFailure] });

    const result = await qualifyDevice({ deviceId: DEVICE_ID, policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'failed',
      failureKind: 'command',
      failure: commandFailure
    });
  });

  it('returns a distinct failed parse outcome instead of a policy block for malformed device evidence', async () => {
    const test = fixture({ responses: [command('not getprop'), ...defaultResponses().slice(1)] });

    const result = await qualifyDevice({ deviceId: DEVICE_ID, policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'failed',
      failureKind: 'parse',
      failure: {
        ok: false,
        classification: 'COMMAND_FAILED',
        stderrTail: expect.stringContaining('Unable to parse device build properties')
      }
    });
  });

  it('blocks an always-on-display device even when the keyguard is reported hidden', async () => {
    const responses = defaultResponses();
    responses[2] = command('mKeyguardShowing=false\nmAodShowing=true\nmAwake=true\n');
    const test = fixture({ responses });

    const result = await qualifyDevice({ deviceId: DEVICE_ID, policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'blocked',
      violations: [expect.objectContaining({ code: 'locked' })]
    });
  });

  it('fails qualification when a thermal dump includes an unrecognized status', async () => {
    const responses = defaultResponses();
    responses[3] = command(
      'Temperature{mValue=35.0, mType=0, mName=CPU, mStatus=0}\nTemperature{mValue=37.0, mType=0, mName=GPU, mStatus=7}\n'
    );
    const test = fixture({ responses });

    const result = await qualifyDevice({ deviceId: DEVICE_ID, policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'failed',
      failureKind: 'parse',
      failure: {
        ok: false,
        classification: 'COMMAND_FAILED',
        stderrTail: expect.stringContaining('Unable to parse device thermal state')
      }
    });
  });

  it('fails qualification when a thermal dump mixes known and unknown textual statuses', async () => {
    const responses = defaultResponses();
    responses[3] = command(
      'Temperature{mValue=35.0, mType=0, mName=CPU, mStatus=0}\nTemperature{mValue=37.0, mType=0, mName=GPU, mStatus=UNKNOWN}\n'
    );
    const test = fixture({ responses });

    const result = await qualifyDevice({ deviceId: DEVICE_ID, policy: policy() }, test.dependencies);

    expect(result).toMatchObject({
      status: 'failed',
      failureKind: 'parse',
      failure: {
        ok: false,
        classification: 'COMMAND_FAILED',
        stderrTail: expect.stringContaining('Unable to parse device thermal state')
      }
    });
  });

  it('blocks a locked snapshot as a measurement policy failure', () => {
    const result = qualifyDeviceSnapshot(snapshot({ locked: true }), policy());

    expect(result).toMatchObject({
      status: 'blocked',
      snapshot: snapshot({ locked: true }),
      violations: [expect.objectContaining({ code: 'locked' })]
    });
  });

  it.each([
    ['blocks a low battery while not charging', 79, false, true, 'blocked'],
    ['allows a low battery when charging is allowed', 79, true, true, 'qualified'],
    ['blocks a low battery while charging when charging is disallowed', 79, true, false, 'blocked'],
    ['allows the exact configured battery floor', 80, false, true, 'qualified']
  ] as const)('%s', (_description, batteryPercent, charging, allowChargingBelowMinimum, status) => {
    const result = qualifyDeviceSnapshot(
      snapshot({ batteryPercent, charging }),
      policy({ allowChargingBelowMinimum })
    );

    expect(result.status).toBe(status);
  });

  it.each([
    ['accepts LIGHT at the LIGHT policy boundary', 'LIGHT', 'LIGHT', 'qualified'],
    ['blocks MODERATE above the LIGHT policy boundary', 'MODERATE', 'LIGHT', 'blocked'],
    ['blocks LIGHT above the NONE policy boundary', 'LIGHT', 'NONE', 'blocked']
  ] as const)('%s', (_description, thermalState, maximumThermalState, status) => {
    const result = qualifyDeviceSnapshot(snapshot({ thermalState }), policy({ maximumThermalState }));

    expect(result.status).toBe(status);
  });

  it('blocks a selected device whose display does not match the reviewed policy', () => {
    const result = qualifyDeviceSnapshot(
      snapshot({ fingerprint: fingerprint({ display: { widthPx: 1080, heightPx: 2399, densityDpi: 420, refreshRateHz: 90 } }) }),
      policy()
    );

    expect(result).toMatchObject({
      status: 'blocked',
      violations: expect.arrayContaining([
        expect.objectContaining({ code: 'displayHeight' }),
        expect.objectContaining({ code: 'displayRefreshRate' })
      ])
    });
  });

  it.each([
    ['build fingerprint', fingerprint({ buildFingerprint: 'other/device:15/build' }), 'buildFingerprint'],
    ['ABI', fingerprint({ abi: 'x86_64' }), 'abi']
  ] as const)('blocks a %s mismatch with a reviewed baseline fingerprint', (_description, expectedFingerprint, code) => {
    const result = qualifyDeviceSnapshot(snapshot(), policy(), expectedFingerprint);

    expect(result).toMatchObject({
      status: 'blocked',
      violations: [expect.objectContaining({ code })]
    });
  });

  it('blocks a baseline fingerprint that omits captured optional display fields because it would produce a different baseline key', () => {
    const result = qualifyDeviceSnapshot(
      snapshot(),
      policy(),
      fingerprint({ display: { widthPx: 1080, heightPx: 2400 } })
    );

    expect(result).toMatchObject({
      status: 'blocked',
      violations: expect.arrayContaining([
        expect.objectContaining({ code: 'displayDensity' }),
        expect.objectContaining({ code: 'displayRefreshRate' })
      ])
    });
  });
});
