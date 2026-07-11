import { EventEmitter } from 'node:events';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { describe, expect, it, afterEach } from 'vitest';
import type { AdbDevice } from '../src/android/adb.js';
import type { AvdInfo } from '../src/android/avd.js';
import {
  ensureEmulator,
  getEmulatorStatus,
  resetEmulatorSessionsForTests,
  resolveEmulatorExecutable,
  stopEmulator,
  wipeEmulator,
  type EmulatorDependencies
} from '../src/android/emulator.js';
import type { CommandResult } from '../src/shared/command.js';
import { fail, ok } from '../src/shared/result.js';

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

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.killed = true;
    this.signalCode = signal;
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
} = {}): {
  dependencies: EmulatorDependencies;
  spawned: Array<{ file: string; args: string[]; options: SpawnOptions; child: FakeChild }>;
  adbCalls: string[][];
} {
  const spawned: Array<{ file: string; args: string[]; options: SpawnOptions; child: FakeChild }> = [];
  const adbCalls: string[][] = [];
  const devices = [...(options.devices ?? [[]])];
  const responses = [...(options.adbResponses ?? [])];
  const times = [...(options.now ?? [0, 1])];
  const spawnError = options.spawnError;

  return {
    dependencies: {
      listAvds: async () => ok({ avds: options.avds ?? [PIXEL] }),
      listDevices: async () => devices.shift() ?? [],
      adb: async (args) => {
        adbCalls.push(args);
        return responses.shift() ?? command();
      },
      emulatorExecutable: '/Android/sdk/emulator/emulator',
      spawn: (file: string, args: string[], options: SpawnOptions) => {
        const child = new FakeChild();
        spawned.push({ file, args, options, child });
        if (spawnError) {
          queueMicrotask(() => child.emit('error', spawnError));
        }
        return child as unknown as ChildProcess;
      },
      now: () => times.shift() ?? Number.MAX_SAFE_INTEGER,
      sleep: async () => undefined,
      pollIntervalMs: 0
    },
    spawned,
    adbCalls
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
      args: ['-avd', PIXEL.name, '-no-snapshot-save', '-no-window', '-no-audio', '-no-snapshot-load']
    });
    expect(spawned[0]?.options).toMatchObject({ shell: false, windowsHide: true, stdio: 'ignore' });
    expect(adbCalls).toEqual([
      ['-s', 'emulator-5554', 'emu', 'avd', 'name'],
      ['-s', 'emulator-5554', 'shell', 'getprop', 'sys.boot_completed'],
      ['-s', 'emulator-5554', 'shell', 'pm', 'path', 'android'],
      ['-s', 'emulator-5554', 'shell', 'dumpsys', 'window']
    ]);
  });

  it('kills only the child it spawned when boot readiness times out', async () => {
    const { dependencies, spawned } = fixture({
      devices: [[], []],
      now: [0, 1, 20]
    });

    const result = await ensureEmulator({ avdName: PIXEL.name, timeoutMs: 10 }, dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'EMULATOR_BOOT_FAILED' });
    expect(spawned).toHaveLength(1);
    expect(spawned[0].child.killed).toBe(true);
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

  it('refuses to stop an external matching emulator', async () => {
    const { dependencies } = fixture({
      devices: [[{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: [command('Pixel_API_35\n')]
    });

    const result = await stopEmulator({ avdName: PIXEL.name }, dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'EMULATOR_NOT_OWNED' });
  });

  it('refuses to stop when a plugin-owned serial now identifies a different AVD', async () => {
    const started = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });
    await expect(ensureEmulator({ avdName: PIXEL.name }, started.dependencies)).resolves.toMatchObject({ ok: true });
    const replacement = fixture({ adbResponses: [command('Other_AVD\nOK\n')] });

    await expect(stopEmulator({ avdName: PIXEL.name }, replacement.dependencies)).resolves.toMatchObject({
      ok: false,
      classification: 'EMULATOR_NOT_OWNED'
    });
    expect(replacement.adbCalls).toEqual([['-s', 'emulator-5554', 'emu', 'avd', 'name']]);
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

  it('starts a wiped AVD with the explicit wipe argument and owns it when ready', async () => {
    const { dependencies, spawned } = fixture({
      devices: [[], [{ id: 'emulator-5554', state: 'device', isEmulator: true, details: {} }]],
      adbResponses: READY_RESPONSES
    });

    const result = await wipeEmulator({ avdName: PIXEL.name, confirmation: `WIPE:${PIXEL.name}`, headless: true }, dependencies);

    expect(result).toMatchObject({ ok: true, owned: true, state: 'ready' });
    expect(spawned[0]?.args).toEqual(['-avd', PIXEL.name, '-wipe-data', '-no-snapshot-save', '-no-window', '-no-audio']);
  });
});
