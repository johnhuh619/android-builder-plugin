import { setTimeout as delay } from 'node:timers/promises';
import { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAdb, mockResolveAdbExecutable, mockCaptureScreencapPng } = vi.hoisted(() => ({
  mockAdb: vi.fn(),
  mockResolveAdbExecutable: vi.fn(() => 'adb'),
  mockCaptureScreencapPng: vi.fn()
}));

vi.mock('../src/android/adb.js', () => ({
  adb: mockAdb,
  resolveAdbExecutable: mockResolveAdbExecutable
}));

vi.mock('../src/android/screencap.js', () => ({
  captureScreencapPng: mockCaptureScreencapPng
}));

import {
  buildMirrorHtml,
  getBrowserMirrorStatus,
  resetBrowserMirrorSessionsForTests,
  startBrowserMirror,
  stopBrowserMirror
} from '../src/mirror/browserMirror.js';

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  await resetBrowserMirrorSessionsForTests();
});

describe('buildMirrorHtml', () => {
  it('renders a browser page with frame polling and click forwarding', () => {
    const html = buildMirrorHtml({ sessionId: 'demo', frameIntervalMs: 750 });
    expect(html).toContain('/frame.png?ts=');
    expect(html).toContain('/tap');
    expect(html).toContain('demo');
  });
});

describe('browser mirror sessions', () => {
  it('starts, reports, and stops a session', async () => {
    const started = await startBrowserMirror({
      sessionId: 'mirror-a',
      deviceId: 'emulator-5554',
      host: '127.0.0.1',
      port: 0,
      frameIntervalMs: 1_000
    });

    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.url).toContain('http://127.0.0.1:');

    const status = getBrowserMirrorStatus('mirror-a');
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.session.deviceId).toBe('emulator-5554');
      expect(status.session.frameIntervalMs).toBe(1_000);
    }

    const stopped = await stopBrowserMirror('mirror-a');
    expect(stopped.ok).toBe(true);
  });

  it('rejects duplicate session ids', async () => {
    await startBrowserMirror({ sessionId: 'same', deviceId: 'one', host: '127.0.0.1', port: 0, frameIntervalMs: 1_000 });
    const duplicate = await startBrowserMirror({
      sessionId: 'same',
      deviceId: 'two',
      host: '127.0.0.1',
      port: 0,
      frameIntervalMs: 1_000
    });
    expect(duplicate.ok).toBe(false);
  });

  it('rejects concurrent duplicate session starts deterministically', async () => {
    const [first, second] = await Promise.all([
      startBrowserMirror({ sessionId: 'same', deviceId: 'one', host: '127.0.0.1', port: 0, frameIntervalMs: 1_000 }),
      startBrowserMirror({ sessionId: 'same', deviceId: 'two', host: '127.0.0.1', port: 0, frameIntervalMs: 1_000 })
    ]);

    const successes = [first, second].filter((result) => result.ok);
    const failures = [first, second].filter((result) => !result.ok);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.stderrTail).toContain('already exists');
  });

  it('returns failures for unknown status and stop requests', async () => {
    const status = getBrowserMirrorStatus('missing');
    expect(status.ok).toBe(false);
    if (!status.ok) {
      expect(status.stderrTail).toContain('does not exist');
    }

    const stopped = await stopBrowserMirror('missing');
    expect(stopped.ok).toBe(false);
    if (!stopped.ok) {
      expect(stopped.stderrTail).toContain('does not exist');
    }
  });

  it('rejects malformed tap payloads before calling adb', async () => {
    const started = await startBrowserMirror({
      sessionId: 'tap-session',
      deviceId: 'emulator-5554',
      host: '127.0.0.1',
      port: 0,
      frameIntervalMs: 1_000
    });

    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const response = await fetch(new URL('/tap', started.url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientX: 'oops',
        clientY: 10,
        elementLeft: 0,
        elementTop: 0,
        elementWidth: 100,
        elementHeight: 200
      })
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      ok: false,
      classification: 'COMMAND_FAILED',
      stderrTail: expect.stringContaining('clientX')
    });
    expect(mockAdb).not.toHaveBeenCalled();
  });

  it('stops sessions even when a frame request is still open', async () => {
    let notifyFrameRequestStarted: (() => void) | undefined;
    const frameRequestStarted = new Promise<void>((resolve) => {
      notifyFrameRequestStarted = resolve;
    });

    mockCaptureScreencapPng.mockImplementation(() => {
      notifyFrameRequestStarted?.();
      return new Promise(() => undefined);
    });

    const started = await startBrowserMirror({
      sessionId: 'cleanup-session',
      deviceId: 'emulator-5554',
      host: '127.0.0.1',
      port: 0,
      frameIntervalMs: 1_000
    });

    expect(started.ok).toBe(true);
    if (!started.ok) return;

    const controller = new AbortController();
    const frameRequest = fetch(new URL('/frame.png', started.url), {
      signal: controller.signal
    }).catch((error: unknown) => error);

    await frameRequestStarted;

    const stopPromise = stopBrowserMirror('cleanup-session');
    const stopResult = await Promise.race([stopPromise, delay(200, 'timeout' as const)]);

    if (stopResult === 'timeout') {
      controller.abort();
      await stopPromise;
    }

    expect(stopResult).not.toBe('timeout');
    await expect(frameRequest).resolves.toBeInstanceOf(Error);
  });

  it('settles a starting session when stop races startup', async () => {
    const listenSpy = vi.spyOn(Server.prototype as Server, 'listen').mockImplementation(function (
      this: Server
    ) {
      return this;
    });

    try {
      const startPromise = startBrowserMirror({
        sessionId: 'startup-race',
        deviceId: 'emulator-5554',
        host: '127.0.0.1',
        port: 0,
        frameIntervalMs: 1_000
      });

      const stopped = await stopBrowserMirror('startup-race');
      expect(stopped.ok).toBe(true);

      const startResult = await Promise.race([startPromise, delay(200, 'timeout' as const)]);
      expect(startResult).not.toBe('timeout');
      expect(startResult).toMatchObject({
        ok: false,
        classification: 'COMMAND_FAILED',
        stderrTail: expect.stringContaining('stopped')
      });
    } finally {
      listenSpy.mockRestore();
    }
  });
});
