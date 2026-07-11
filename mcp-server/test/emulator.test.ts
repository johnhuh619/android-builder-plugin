import { EventEmitter } from 'node:events';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { describe, expect, it, afterEach } from 'vitest';
import type { AdbDevice } from '../src/android/adb.js';
import type { AvdInfo } from '../src/android/avd.js';
import type { AvdExclusiveLease, EmulatorConsoleReporter } from '../src/android/emulatorRuntime.js';
import {
  ensureEmulator,
  getEmulatorStatus,
  resetEmulatorSessionsForTests,
  resolveEmulatorExecutable,
  stopEmulator,
  wipeEmulator,
  type EmulatorDependencies
} from '../src/android/emulator.js';
import type { CommandOptions, CommandResult } from '../src/shared/command.js';
import { fail, ok, type Failure, type Success } from '../src/shared/result.js';

const PIXEL: AvdInfo = {
  name: 'Pixel_API_35',
  path: '/Users/tester/.android/avd/Pixel_API_35.avd',
  target: 'android-35',
  apiLevel: 35,
  abi: 'x86_64',
  device: 'Pixel 8'
};

class FakeChild extends EventEmitter {
  pid = 4242;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  signals: NodeJS.Signals[] = [];

  constructor(private readonly markSignalOnKill = true) {
    super();
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.killed = true;
    this.signals.push(signal);
    if (this.markSignalOnKill) {
      this.signalCode = signal;
    }
    return true;
  }
}

function command(stdout = ''): CommandResult {
  return ok({ command: 'adb', exitCode: 0 as const, stdout, stderr: '' });
}

function fixture(options: {
  avds?: AvdInfo[];
  devices?: AdbDevice[][];
  adbResponses?: CommandResult[];
  now?: number[];
  spawnError?: Error;
  markSignalOnKill?: boolean;
  consoleReport?: Success<{ consolePort: number; deviceId: string }> | Failure;
} = {}): {
  dependencies: EmulatorDependencies;
  spawned: Array<{ file: string; args: string[]; options: SpawnOptions; child: FakeChild }>;
  adbCalls: string[][];
  adbOptions: Array<CommandOptions | undefined>;
  listDeviceOptions: Array<CommandOptions | undefined>;
  wipeLeaseCalls: string[];
  resetAvdCalls: string[];
  releasedLeases: number[];
} {
  const spawned: Array<{ file: string; args: string[]; options: SpawnOptions; child: FakeChild }> = [];
  const adbCalls: string[][] = [];
  const adbOptions: Array<CommandOptions | undefined> = [];
  const listDeviceOptions: Array<CommandOptions | undefined> = [];
  const wipeLeaseCalls: string[] = [];
  const resetAvdCalls: string[] = [];
  const releasedLeases: number[] = [];
  const devices = [...(options.devices ?? [[]])];
  const responses = [...(options.adbResponses ?? [])];
  const times = [...(options.now ?? [0])];
  let lastTime = times[0] ?? 0;
  const spawnError = options.spawnError;
  const markSignalOnKill = options.markSignalOnKill ?? true;
  const consoleReport = options.consoleReport ?? ok({ consolePort: 5554, deviceId: 'emulator-5554' });

  return {
    dependencies: {
      listAvds: async () => ok({ avds: options.avds ?? [PIXEL] }),
      listDevices: async (commandOptions?: CommandOptions) => {
        listDeviceOptions.push(commandOptions);
        return devices.shift() ?? [];
      },
      adb: async (args, commandOptions?: CommandOptions) => {
        adbCalls.push(args);
        adbOptions.push(commandOptions);
        return responses.shift() ?? command();
      },
      emulatorExecutable: '/Android/sdk/emulator/emulator',
      spawn: (file: string, args: string[], options: SpawnOptions) => {
        const child = new FakeChild(markSignalOnKill);
        spawned.push({ file, args, options, child });
        if (spawnError) {
          queueMicrotask(() => child.emit('error', spawnError));
        }
        return child as unknown as ChildProcess;
      },
      now: () => {
        const nextTime = times.shift();
        if (nextTime !== undefined) {
          lastTime = nextTime;
        }
        return lastTime;
      },
      sleep: async () => undefined,
      pollIntervalMs: 0,
      openConsolePortReporter: async () => {
        const reporter: EmulatorConsoleReporter = {
          reportArgument: 'tcp:43123,max=180',
          reportedDevice: Promise.resolve(consoleReport),
          close: async () => undefined
        };
        return ok({ reporter });
      },
      acquireExclusiveAvdLease: async (avdPath) => {
        wipeLeaseCalls.push(avdPath);
        let held = true;
        const lease: AvdExclusiveLease = {
          avdPath,
          isHeld: async () => held,
          release: async () => {
            if (!held) return;
            held = false;
            releasedLeases.push(1);
          }
        };
        return ok({ lease });
      },
      resetAvdData: async (_avdName, lease, _operation) => {
        resetAvdCalls.push(lease.avdPath);
        return ok({ avdPath: lease.avdPath, removed: [] });
      }
    },
    spawned,
    adbCalls,
    adbOptions,
    listDeviceOptions,
    wipeLeaseCalls,
    resetAvdCalls,
    releasedLeases
  };
}

const READY_RESPONSES = [
  command('Pixel_API_35\nOK\n'),
  command('1\n'),
  command('package:/system/framework/framework-res.apk\n'),
  command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n')
];

afterEach(async () => {
  await resetEmulatorSessionsForTests();
});

describe('owned emulator lifecycle', () => {
  it('resolves the emulator executable through PATH, Homebrew, and Android Studio SDK locations', () => {
    const home = '/Users/tester';

    expect(
      resolveEmulatorExecutable({ PATH: '/bin:/tools' }, home, (path) => path === '/tools/emulator')
    ).toBe('/tools/emulator');
    expect(resolveEmulatorExecutable({}, home, (path) => path === '/opt/homebrew/bin/emulator')).toBe(
      '/opt/homebrew/bin/emulator'
    );
    expect(
      resolveEmulatorExecutable(
        {},
        home,
        (path) => path === `${home}/Library/Android/sdk` || path === `${home}/Library/Android/sdk/emulator/emulator`
      )
    ).toBe(`${home}/Library/Android/sdk/emulator/emulator`);
  });

  it('uses the matching AVD from Task 3 definitions without reordering them', async () => {
    const tablet = { ...PIXEL, name: 'Tablet_API_34', apiLevel: 34 };
    const { dependencies } = fixture({ avds: [PIXEL, tablet] });

    const result = await getEmulatorStatus({ avdName: 'Tablet_API_34' }, dependencies);

    expect(result).toMatchObject({ ok: true, avdName: 'Tablet_API_34', state: 'stopped' });
  });

  it('starts the readiness deadline before AVD discovery', async () => {
    const test = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES,
      now: Array.from({ length: 20 }, (_, index) => index)
    });
    let discoveryOptions: CommandOptions | undefined;
    test.dependencies.listAvds = async (options?: CommandOptions) => {
      discoveryOptions = options;
      return ok({ avds: [PIXEL] });
    };

    await expect(ensureEmulator({ avdName: PIXEL.name, timeoutMs: 100 }, test.dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'ready'
    });
    expect(discoveryOptions?.timeoutMs).toBeGreaterThan(0);
    expect(discoveryOptions?.timeoutMs).toBeLessThanOrEqual(100);
  });

  it('accepts a valid AVD name that begins with OK', async () => {
    const okay = { ...PIXEL, name: 'Okay_API_35' };
    const test = fixture({
      avds: [okay],
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [
        command('Okay_API_35\nOK\n'),
        command('1\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n')
      ]
    });

    await expect(getEmulatorStatus({ avdName: okay.name }, test.dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'ready'
    });
  });

  it.each([
    { count: 0, avds: [] },
    { count: 2, avds: [PIXEL, { ...PIXEL, name: 'Tablet_API_34' }] }
  ])(
    'rejects an implicit AVD choice when discovery returns $count candidates',
    async ({ avds }) => {
      const { dependencies } = fixture({ avds });

      const result = await getEmulatorStatus({}, dependencies);

      expect(result).toMatchObject({ ok: false, classification: 'AVD_NOT_FOUND' });
    }
  );

  it('reuses a matching ready emulator without taking ownership', async () => {
    const { dependencies, spawned } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });

    const result = await ensureEmulator({ avdName: PIXEL.name }, dependencies);

    expect(result).toEqual({
      ok: true,
      avdName: PIXEL.name,
      deviceId: 'emulator-5554',
      state: 'ready',
      owned: false,
      pid: null,
      bootCompleted: true,
      packageManagerReady: true,
      unlocked: true
    });
    expect(spawned).toEqual([]);
  });

  it('requires an interactive awake signal in addition to an unlocked lockscreen', async () => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [
        command('Pixel_API_35\nOK\n'),
        command('1\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command('mShowingLockscreen=false\nmDreamingLockscreen=false\n')
      ]
    });

    await expect(getEmulatorStatus({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'starting',
      unlocked: false
    });
  });

  it('rejects contradictory window output that still reports a visible lockscreen or dream', async () => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [
        command('Pixel_API_35\nOK\n'),
        command('1\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command(
          'mShowingLockscreen=true\nmShowingLockscreen=false\nmShowingDream=true\nmShowingDream=false\nmAwake=true\n'
        )
      ]
    });

    await expect(getEmulatorStatus({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'starting',
      unlocked: false
    });
  });

  it('rejects contradictory Android 36.1 keyguard monitor output', async () => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [
        command('Pixel_API_35\nOK\n'),
        command('1\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command('isKeyguardShowing=true\nisKeyguardShowing=false\nmShowingDream=false\nmAwake=true\n')
      ]
    });

    await expect(getEmulatorStatus({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'starting',
      unlocked: false
    });
  });

  it.each([
    [
      'classic policy output',
      'mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n'
    ],
    [
      'Android 36 dream output',
      'mShowingLockscreen=false\nmShowingDream=false\nmAwake=true\n'
    ],
    [
      'status-bar keyguard output',
      'isStatusBarKeyguard=false\nmShowingDream=false\nmInteractive=true\n'
    ],
    [
      'Android 36.1 keyguard monitor output',
      'isKeyguardShowing=false\nmShowingDream=false\nmDreamingLockscreen=false\nmAwake=true\n'
    ]
  ])('accepts an unlocked interactive window fixture: %s', async (_description, windowOutput) => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [
        command('Pixel_API_35\nOK\n'),
        command('1\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command(windowOutput)
      ]
    });

    await expect(getEmulatorStatus({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'ready',
      unlocked: true
    });
  });

  it('starts a stopped AVD and waits for every readiness predicate', async () => {
    const { dependencies, spawned, adbCalls } = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });

    const result = await ensureEmulator({ avdName: PIXEL.name, headless: true, coldBoot: true }, dependencies);

    expect(result).toMatchObject({ ok: true, deviceId: 'emulator-5554', state: 'ready', owned: true, pid: 4242 });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]).toMatchObject({
      file: '/Android/sdk/emulator/emulator',
      args: [
        '-avd',
        PIXEL.name,
        '-report-console',
        'tcp:43123,max=180',
        '-no-snapshot-save',
        '-no-window',
        '-no-audio',
        '-no-snapshot-load'
      ]
    });
    expect(spawned[0]?.options).toMatchObject({ shell: false, windowsHide: true, stdio: 'ignore' });
    expect(adbCalls).toEqual([
      ['-s', 'emulator-5554', 'emu', 'avd', 'name'],
      ['-s', 'emulator-5554', 'shell', 'getprop', 'sys.boot_completed'],
      ['-s', 'emulator-5554', 'shell', 'pm', 'path', 'android'],
      ['-s', 'emulator-5554', 'shell', 'dumpsys', 'window']
    ]);
  });

  it('owns only the exact serial reported by its spawned emulator', async () => {
    const external = { id: 'emulator-5554', state: 'device', isEmulator: true, details: {} };
    const reported = { id: 'emulator-5556', state: 'device', isEmulator: true, details: {} };
    const test = fixture({
      devices: [[], [external, reported]],
      consoleReport: ok({ consolePort: 5556, deviceId: 'emulator-5556' }),
      adbResponses: [
        command('Pixel_API_35\nOK\n'),
        command('1\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n')
      ]
    });

    await expect(ensureEmulator({ avdName: PIXEL.name }, test.dependencies)).resolves.toMatchObject({
      ok: true,
      deviceId: 'emulator-5556',
      owned: true,
      state: 'ready'
    });
    expect(test.adbCalls.every((args) => args[1] === 'emulator-5556')).toBe(true);
  });

  it('resolves the requested AVD once instead of rerunning discovery during boot polling', async () => {
    const test = fixture({
      devices: [
        [],
        [],
        [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]
      ],
      adbResponses: READY_RESPONSES
    });
    let avdDiscoveryCalls = 0;
    test.dependencies.listAvds = async () => {
      avdDiscoveryCalls += 1;
      return ok({ avds: [PIXEL] });
    };

    await expect(ensureEmulator({ avdName: PIXEL.name }, test.dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'ready'
    });

    expect(avdDiscoveryCalls).toBe(1);
  });

  it('serializes concurrent ensures so they spawn one emulator child', async () => {
    const test = fixture();
    const readyDevice = { id: 'emulator-5554', state: 'device', isEmulator: true, details: {} };
    test.dependencies.listDevices = async () => (test.spawned.length === 0 ? [] : [readyDevice]);
    test.dependencies.adb = async (args) => {
      const operation = args.slice(2).join(' ');
      if (operation === 'emu avd name') return command('Pixel_API_35\nOK\n');
      if (operation === 'shell getprop sys.boot_completed') return command('1\n');
      if (operation === 'shell pm path android') return command('package:/system/framework/framework-res.apk\n');
      if (operation === 'shell dumpsys window') {
        return command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n');
      }
      return fail('COMMAND_FAILED', 'adb', 1, '', `unexpected args: ${args.join(' ')}`);
    };

    const results = await Promise.all([
      ensureEmulator({ avdName: PIXEL.name }, test.dependencies),
      ensureEmulator({ avdName: PIXEL.name }, test.dependencies)
    ]);

    expect(results).toEqual([
      expect.objectContaining({ ok: true, deviceId: 'emulator-5554' }),
      expect.objectContaining({ ok: true, deviceId: 'emulator-5554' })
    ]);
    expect(test.spawned).toHaveLength(1);
  });

  it('expires a queued ensure without starting it and keeps a later mutation behind the active predecessor', async () => {
    const test = fixture();
    const readyDevice = { id: 'emulator-5554', state: 'device', isEmulator: true, details: {} };
    let releaseFirst: () => void = () => undefined;
    let markFirstDiscovery: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstDiscovery = new Promise<void>((resolve) => {
      markFirstDiscovery = resolve;
    });
    let discoveryCalls = 0;
    let firstFinished = false;
    let laterOvertookFirst = false;
    test.dependencies.listAvds = async () => {
      discoveryCalls += 1;
      if (discoveryCalls === 1) {
        markFirstDiscovery();
        await firstGate;
      } else if (!firstFinished) {
        laterOvertookFirst = true;
      }
      return ok({ avds: [PIXEL] });
    };
    test.dependencies.listDevices = async () => test.spawned.length === 0 ? [] : [readyDevice];
    test.dependencies.adb = async (args) => {
      const operation = args.slice(2).join(' ');
      if (operation === 'emu avd name') return command('Pixel_API_35\nOK\n');
      if (operation === 'shell getprop sys.boot_completed') return command('1\n');
      if (operation === 'shell pm path android') return command('package:/system/framework/framework-res.apk\n');
      if (operation === 'shell dumpsys window') {
        return command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n');
      }
      return fail('COMMAND_FAILED', 'adb', 1, '', `unexpected args: ${args.join(' ')}`);
    };

    const first = ensureEmulator({ avdName: PIXEL.name, timeoutMs: 1_000 }, test.dependencies);
    void first.then(() => {
      firstFinished = true;
    });
    await firstDiscovery;
    const timedOut = ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, test.dependencies);
    const third = ensureEmulator({ avdName: PIXEL.name, timeoutMs: 1_000 }, test.dependencies);

    try {
      const timedOutResult = await Promise.race([
        timedOut,
        new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 50))
      ]);
      expect(timedOutResult).not.toBe('pending');
      expect(timedOutResult).toMatchObject({ ok: false, classification: 'EMULATOR_BOOT_FAILED' });
      expect(discoveryCalls).toBe(1);
      expect(test.spawned).toHaveLength(0);

      releaseFirst();
      await expect(first).resolves.toMatchObject({ ok: true, owned: true, state: 'ready' });
      await expect(third).resolves.toMatchObject({ ok: true, owned: true, state: 'ready' });
      expect(laterOvertookFirst).toBe(false);
      expect(discoveryCalls).toBe(2);
    } finally {
      releaseFirst();
      await Promise.allSettled([first, timedOut, third]);
    }
  });

  it('serializes ensure against wipe for the same AVD', async () => {
    const test = fixture();
    const readyDevice = { id: 'emulator-5554', state: 'device', isEmulator: true, details: {} };
    test.dependencies.listDevices = async () => (test.spawned.length === 0 ? [] : [readyDevice]);
    test.dependencies.adb = async (args) => {
      const operation = args.slice(2).join(' ');
      if (operation === 'emu avd name') return command('Pixel_API_35\nOK\n');
      if (operation === 'shell getprop sys.boot_completed') return command('1\n');
      if (operation === 'shell pm path android') return command('package:/system/framework/framework-res.apk\n');
      if (operation === 'shell dumpsys window') {
        return command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n');
      }
      return fail('COMMAND_FAILED', 'adb', 1, '', `unexpected args: ${args.join(' ')}`);
    };

    const [ensured, wiped] = await Promise.all([
      ensureEmulator({ avdName: PIXEL.name }, test.dependencies),
      wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}` }, test.dependencies)
    ]);

    expect(ensured).toMatchObject({ ok: true, owned: true });
    expect(wiped).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(test.spawned).toHaveLength(1);
  });

  it('kills only the child it spawned when boot readiness times out', async () => {
    const { dependencies, spawned } = fixture({
      devices: [[], []],
      now: [0, 1, 1, 1, 1, 1, 20]
    });

    const result = await ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'EMULATOR_BOOT_FAILED' });
    expect(spawned).toHaveLength(1);
    expect(spawned[0].child.killed).toBe(true);
  });

  it('bounds every boot discovery and readiness probe by the remaining deadline', async () => {
    const test = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES,
      now: Array.from({ length: 20 }, (_, index) => index)
    });

    await expect(ensureEmulator({ avdName: PIXEL.name, timeoutMs: 100 }, test.dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'ready'
    });

    const probeOptions = [...test.listDeviceOptions, ...test.adbOptions];
    expect(probeOptions).toHaveLength(6);
    expect(probeOptions.every((options) => options && options.timeoutMs! > 0 && options.timeoutMs! <= 100)).toBe(true);
  });

  it('clamps the readiness poll sleep to the remaining deadline', async () => {
    const test = fixture({
      devices: [[], []],
      now: [0, 90, 90, 90, 90, 90, 90, 90, 101]
    });
    const sleeps: number[] = [];
    test.dependencies.pollIntervalMs = 1_000;
    test.dependencies.sleep = async (milliseconds) => {
      sleeps.push(milliseconds);
    };

    await expect(
      ensureEmulator({ avdName: PIXEL.name, timeoutMs: 100 }, test.dependencies)
    ).resolves.toMatchObject({ ok: false, classification: 'EMULATOR_BOOT_FAILED' });

    expect(sleeps[0]).toBeLessThanOrEqual(10);
  });

  it('does not spawn after the preflight status consumes the readiness deadline', async () => {
    const test = fixture({ devices: [[]], now: [0, 9, 11] });

    await expect(
      ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, test.dependencies)
    ).resolves.toMatchObject({ ok: false, classification: 'EMULATOR_BOOT_FAILED' });
    expect(test.spawned).toEqual([]);
  });

  it('waits for child termination evidence after a boot timeout', async () => {
    const test = fixture({
      devices: [[], []],
      now: [0, 1, 1, 1, 1, 1, 20],
      markSignalOnKill: false
    });
    let finishTerminationWait: () => void = () => undefined;
    test.dependencies.sleep = async () => {
      await new Promise<void>((resolve) => {
        finishTerminationWait = resolve;
      });
    };

    const operation = ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, test.dependencies);
    const earlyResult = await Promise.race([
      operation.then(() => 'settled' as const),
      new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 20))
    ]);

    expect(earlyResult).toBe('waiting');
    expect(test.spawned[0]?.child.killed).toBe(true);
    test.spawned[0]!.child.signalCode = 'SIGTERM';
    test.spawned[0]!.child.emit('exit', null, 'SIGTERM');
    await expect(operation).resolves.toMatchObject({ ok: false, classification: 'EMULATOR_BOOT_FAILED' });
    finishTerminationWait();
  });

  it('escalates and reports when spawned-child termination cannot be confirmed', async () => {
    const test = fixture({
      devices: [[], []],
      now: [0, 1, 1, 1, 1, 1, 20],
      markSignalOnKill: false
    });

    await expect(
      ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, test.dependencies)
    ).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('Unable to confirm termination of spawned emulator process 4242')
    });
    expect(test.spawned[0]?.child.signals).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it('clears a discovered serial from ownership when that launch later times out', async () => {
    const { dependencies } = fixture({
      devices: [
        [],
        [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }],
        []
      ],
      adbResponses: [
        command('Pixel_API_35\n'),
        command('0\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command('mShowingLockscreen=false\nmDreamingLockscreen=false\n')
      ],
      now: [0, 1, 20]
    });

    await expect(ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED'
    });

    await expect(stopEmulator({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_NOT_OWNED'
    });
  });

  it('does not let a stale child listener erase newer ownership for the same serial', async () => {
    const timedOut = fixture({
      devices: [
        [],
        [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]
      ],
      adbResponses: [
        command('Pixel_API_35\nOK\n'),
        command('0\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n')
      ],
      now: [0, 20]
    });
    await expect(ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, timedOut.dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED'
    });

    const replacement = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await expect(ensureEmulator({ avdName: PIXEL.name }, replacement.dependencies)).resolves.toMatchObject({
      ok: true,
      owned: true
    });
    timedOut.spawned[0]?.child.emit('close', 0, null);

    const status = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await expect(getEmulatorStatus({ avdName: PIXEL.name }, status.dependencies)).resolves.toMatchObject({
      ok: true,
      owned: true
    });
  });

  it('returns promptly when its spawned emulator exits with an error', async () => {
    const { dependencies } = fixture({
      devices: [[], []],
      now: [0, 1],
      spawnError: new Error('emulator binary failed')
    });

    await expect(ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('emulator binary failed')
    });
  });

  it('interrupts a pending poll sleep when the spawned child fails', async () => {
    const test = fixture({
      devices: [[], []],
      now: [0, 1, 2, 3]
    });
    test.dependencies.sleep = async () => {
      queueMicrotask(() => test.spawned[0]?.child.emit('error', new Error('failed during sleep')));
      return await new Promise<void>(() => undefined);
    };

    const result = await Promise.race([
      ensureEmulator({ avdName: PIXEL.name, timeoutMs: 100 }, test.dependencies),
      new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 20))
    ]);

    expect(result).not.toBe('hung');
    expect(result).toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('failed during sleep')
    });
  });

  it('retains discovered ownership when child-error cleanup cannot confirm termination', async () => {
    const test = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [
        command('Pixel_API_35\nOK\n'),
        command('0\n'),
        command('package:/system/framework/framework-res.apk\n'),
        command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n')
      ],
      now: [0, 1, 2, 3],
      markSignalOnKill: false
    });
    let sleepCalls = 0;
    test.dependencies.sleep = async () => {
      sleepCalls += 1;
      if (sleepCalls === 1) {
        queueMicrotask(() => test.spawned[0]?.child.emit('error', new Error('transport failed')));
        return await new Promise<void>(() => undefined);
      }
    };

    await expect(ensureEmulator({ avdName: PIXEL.name, timeoutMs: 100 }, test.dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('Unable to confirm termination')
    });

    const status = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await expect(getEmulatorStatus({ avdName: PIXEL.name }, status.dependencies)).resolves.toMatchObject({
      ok: true,
      owned: true,
      pid: 4242
    });
  });

  it('retains a pending child without a serial so a later ensure cannot spawn a duplicate', async () => {
    const first = fixture({
      devices: [[]],
      now: [0, 1, 1],
      markSignalOnKill: false,
      consoleReport: fail('EMULATOR_BOOT_FAILED', 'receive emulator console port', null, '', 'no report')
    });
    await expect(
      ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, first.dependencies)
    ).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('Unable to confirm termination')
    });

    const retry = fixture({ devices: [[]], now: [0, 9, 11] });
    await expect(
      ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, retry.dependencies)
    ).resolves.toMatchObject({ ok: false, classification: 'EMULATOR_BOOT_FAILED' });
    expect(retry.spawned).toEqual([]);
  });

  it('refuses to stop an external matching emulator', async () => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [command('Pixel_API_35\n')]
    });

    const result = await stopEmulator({ avdName: PIXEL.name }, dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'EMULATOR_NOT_OWNED' });
  });

  it('stops the spawned host child directly without issuing an adb console kill', async () => {
    const started = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await expect(ensureEmulator({ avdName: PIXEL.name }, started.dependencies)).resolves.toMatchObject({ ok: true });
    const stopping = fixture({ devices: [[]] });

    await expect(stopEmulator({ avdName: PIXEL.name }, stopping.dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'stopped'
    });
    expect(started.spawned[0]?.child.signals).toEqual(['SIGTERM']);
    expect(stopping.adbCalls).toEqual([]);
  });

  it('waits for the owned emulator serial to disappear after host termination', async () => {
    const started = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await ensureEmulator({ avdName: PIXEL.name }, started.dependencies);
    const stopping = fixture({
      devices: [
        [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }],
        []
      ]
    });

    await expect(stopEmulator({ avdName: PIXEL.name }, stopping.dependencies)).resolves.toMatchObject({
      ok: true,
      state: 'stopped'
    });
    expect(stopping.listDeviceOptions).toHaveLength(2);
  });

  it('does not finish stop until the owned host child terminates', async () => {
    const started = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES,
      markSignalOnKill: false
    });
    await ensureEmulator({ avdName: PIXEL.name }, started.dependencies);
    let releaseGrace: () => void = () => undefined;
    const stopping = fixture({
      devices: [[]]
    });
    stopping.dependencies.sleep = async () => {
      await new Promise<void>((resolve) => {
        releaseGrace = resolve;
      });
    };

    const operation = stopEmulator({ avdName: PIXEL.name }, stopping.dependencies);
    const earlyResult = await Promise.race([
      operation.then(() => 'settled' as const),
      new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 20))
    ]);
    expect(earlyResult).toBe('waiting');

    started.spawned[0]!.child.signalCode = 'SIGTERM';
    started.spawned[0]!.child.emit('exit', null, 'SIGTERM');
    releaseGrace();
    await expect(operation).resolves.toMatchObject({ ok: true, state: 'stopped' });
  });

  it('clamps stop polling to the remaining timeout budget', async () => {
    const started = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await ensureEmulator({ avdName: PIXEL.name }, started.dependencies);
    const stopping = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      now: [0, 29_980, 29_990, 30_001]
    });
    const sleeps: number[] = [];
    stopping.dependencies.pollIntervalMs = 1_000;
    stopping.dependencies.sleep = async (milliseconds) => {
      sleeps.push(milliseconds);
    };

    await expect(stopEmulator({ avdName: PIXEL.name }, stopping.dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_TIMEOUT',
      command: 'stop emulator'
    });
    expect(sleeps).toEqual([10]);
  });

  it('reports a stop timeout if the budget expires before serial polling', async () => {
    const started = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await ensureEmulator({ avdName: PIXEL.name }, started.dependencies);
    const stopping = fixture({ now: [0, 30_001] });

    await expect(stopEmulator({ avdName: PIXEL.name }, stopping.dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_TIMEOUT',
      command: 'stop emulator'
    });
    expect(stopping.adbCalls).toEqual([]);
  });

  it('serializes stop against a concurrent ensure for the same AVD', async () => {
    const started = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES,
      markSignalOnKill: false
    });
    await ensureEmulator({ avdName: PIXEL.name }, started.dependencies);

    let releaseStop: () => void = () => undefined;
    let markStopStarted: () => void = () => undefined;
    const stopGate = new Promise<void>((resolve) => {
      releaseStop = resolve;
    });
    const stopStarted = new Promise<void>((resolve) => {
      markStopStarted = resolve;
    });
    const stopping = fixture({ devices: [[]] });
    stopping.dependencies.sleep = async () => {
      markStopStarted();
      await stopGate;
    };
    const restarted = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    let restartDiscoveryCalls = 0;
    restarted.dependencies.listAvds = async () => {
      restartDiscoveryCalls += 1;
      return ok({ avds: [PIXEL] });
    };

    const stoppingOperation = stopEmulator({ avdName: PIXEL.name }, stopping.dependencies);
    await stopStarted;
    const ensureOperation = ensureEmulator({ avdName: PIXEL.name }, restarted.dependencies);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(restartDiscoveryCalls).toBe(0);
    expect(restarted.spawned).toHaveLength(0);

    started.spawned[0]!.child.signalCode = 'SIGTERM';
    started.spawned[0]!.child.emit('exit', null, 'SIGTERM');
    releaseStop();
    await expect(stoppingOperation).resolves.toMatchObject({ ok: true, state: 'stopped' });
    await expect(ensureOperation).resolves.toMatchObject({ ok: true, state: 'ready', owned: true });
    expect(restarted.spawned).toHaveLength(1);
  });

  it('clears ownership when its spawned emulator child exits', async () => {
    const { dependencies, spawned } = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await expect(ensureEmulator({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({ ok: true });
    spawned[0]?.child.emit('exit', 1, null);

    await expect(stopEmulator({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_NOT_OWNED'
    });
  });

  it('propagates adb device-list failures instead of reporting the AVD stopped', async () => {
    const { dependencies } = fixture();
    const deviceFailure = fail('COMMAND_FAILED', 'adb devices -l', 1, '', 'adb unavailable');
    dependencies.listDevices = async () => deviceFailure;

    await expect(getEmulatorStatus({ avdName: PIXEL.name }, dependencies)).resolves.toEqual(deviceFailure);
  });

  it('fails closed when a visible emulator identity probe fails', async () => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'offline', isEmulator: true, details: {} }]],
      adbResponses: [fail('COMMAND_FAILED', 'adb emu avd name', 1, '', 'device offline')]
    });

    await expect(getEmulatorStatus({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('emulator-5554')
    });
  });

  it.each([
    ['warning output', 'WARNING: transport delay\nPixel_API_35\nOK\n'],
    ['KO response', 'KO: emulator not ready\n'],
    ['control-only response', 'OK\n'],
    ['multiple names', 'Pixel_API_35\nOther_AVD\nOK\n']
  ])('fails closed for malformed AVD-name protocol: %s', async (_description, stdout) => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [command(stdout)]
    });

    await expect(getEmulatorStatus({ avdName: PIXEL.name }, dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_BOOT_FAILED',
      stderrTail: expect.stringContaining('malformed')
    });
  });

  it.each([
    ['status', (dependencies: EmulatorDependencies) => getEmulatorStatus({ avdName: '   ' }, dependencies)],
    ['ensure', (dependencies: EmulatorDependencies) => ensureEmulator({ avdName: '   ' }, dependencies)],
    ['stop', (dependencies: EmulatorDependencies) => stopEmulator({ avdName: '   ' }, dependencies)],
    [
      'wipe',
      (dependencies: EmulatorDependencies) =>
        wipeEmulator({ avdName: '   ', confirmation: 'WIPE:   ' }, dependencies)
    ]
  ])('rejects a whitespace-only AVD name at the direct %s boundary', async (_operation, invoke) => {
    const { dependencies, spawned } = fixture();

    await expect(invoke(dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'AVD_NOT_FOUND',
      stderrTail: expect.stringContaining('blank')
    });
    expect(spawned).toEqual([]);
  });

  it('rejects a mismatched wipe confirmation before spawning an emulator', async () => {
    const { dependencies, spawned } = fixture();

    const result = await wipeEmulator({ avdName: PIXEL.name, confirmation: 'WIPE:other' }, dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'DESTRUCTIVE_CONFIRMATION_REQUIRED' });
    expect(spawned).toEqual([]);
  });

  it('requires an AVD to be stopped before wiping it', async () => {
    const { dependencies, spawned } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [command('Pixel_API_35\n')]
    });

    const result = await wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}` }, dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(spawned).toEqual([]);
  });

  it('rechecks stopped state while holding the exclusive AVD lease', async () => {
    const test = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });

    await expect(
      wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}` }, test.dependencies)
    ).resolves.toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(test.wipeLeaseCalls).toEqual([PIXEL.path]);
    expect(test.resetAvdCalls).toEqual([]);
    expect(test.releasedLeases).toHaveLength(1);
    expect(test.spawned).toEqual([]);
  });

  it('does not spawn a wipe after its preflight consumes the readiness deadline', async () => {
    const test = fixture({ devices: [[]], now: [0, 9, 11] });

    await expect(
      wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}`, timeoutMs: 10 }, test.dependencies)
    ).resolves.toMatchObject({ ok: false, classification: 'COMMAND_TIMEOUT', command: 'wipe emulator' });
    expect(test.spawned).toEqual([]);
  });

  it('reports a queued wipe deadline before its mutation body starts', async () => {
    const test = fixture();
    const readyDevice = { id: 'emulator-5554', state: 'device', isEmulator: true, details: {} };
    let releaseFirst: () => void = () => undefined;
    let markFirstDiscovery: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstDiscovery = new Promise<void>((resolve) => {
      markFirstDiscovery = resolve;
    });
    let discoveryCalls = 0;
    test.dependencies.listAvds = async () => {
      discoveryCalls += 1;
      if (discoveryCalls === 1) {
        markFirstDiscovery();
        await firstGate;
      }
      return ok({ avds: [PIXEL] });
    };
    test.dependencies.listDevices = async () => test.spawned.length === 0 ? [] : [readyDevice];
    test.dependencies.adb = async (args) => {
      const operation = args.slice(2).join(' ');
      if (operation === 'emu avd name') return command('Pixel_API_35\nOK\n');
      if (operation === 'shell getprop sys.boot_completed') return command('1\n');
      if (operation === 'shell pm path android') return command('package:/system/framework/framework-res.apk\n');
      if (operation === 'shell dumpsys window') {
        return command('mShowingLockscreen=false\nmDreamingLockscreen=false\nmAwake=true\n');
      }
      return fail('COMMAND_FAILED', 'adb', 1, '', `unexpected args: ${args.join(' ')}`);
    };

    const first = ensureEmulator({ avdName: PIXEL.name, timeoutMs: 1_000 }, test.dependencies);
    await firstDiscovery;
    const wiping = wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}`, timeoutMs: 10 }, test.dependencies);

    try {
      const result = await Promise.race([
        wiping,
        new Promise<'pending'>((resolve) => setTimeout(() => resolve('pending'), 50))
      ]);
      expect(result).not.toBe('pending');
      expect(result).toMatchObject({ ok: false, classification: 'COMMAND_TIMEOUT', command: 'wipe emulator' });
      expect(discoveryCalls).toBe(1);
    } finally {
      releaseFirst();
      await Promise.allSettled([first, wiping]);
    }
  });

  it.each([
    ['discovery', [0, 10]],
    ['stopped-state preflight', [0, 1, 10]],
    ['lease acquisition', [0, 1, 1, 10]]
  ])('reports a pre-reset wipe deadline during %s', async (_stage, now) => {
    const test = fixture({ devices: [[]], now });

    await expect(
      wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}`, timeoutMs: 10 }, test.dependencies)
    ).resolves.toMatchObject({ ok: false, classification: 'COMMAND_TIMEOUT', command: 'wipe emulator' });
    expect(test.spawned).toEqual([]);
  });

  it('starts a safely reset AVD without delegating destructive cleanup to the emulator launcher', async () => {
    const test = fixture({
      devices: [[], [], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });

    const result = await wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}`, headless: true }, test.dependencies);

    expect(result).toMatchObject({ ok: true, owned: true, state: 'ready' });
    expect(test.wipeLeaseCalls).toEqual([PIXEL.path]);
    expect(test.resetAvdCalls).toEqual([PIXEL.path]);
    expect(test.releasedLeases).toHaveLength(1);
    expect(test.spawned[0]?.args).not.toContain('-wipe-data');
  });
});
