import { afterEach, describe, expect, it } from 'vitest';
import {
  buildMirrorHtml,
  getBrowserMirrorStatus,
  resetBrowserMirrorSessionsForTests,
  startBrowserMirror,
  stopBrowserMirror
} from '../src/mirror/browserMirror.js';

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
});
