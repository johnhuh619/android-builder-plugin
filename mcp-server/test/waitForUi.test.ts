import { describe, expect, it } from 'vitest';
import { waitForUi, type WaitForUiDependencies } from '../src/android/waitForUi.js';
import { fail, ok } from '../src/shared/result.js';

function hierarchy(...nodes: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><hierarchy rotation="0">${nodes.join('')}</hierarchy>`;
}

function node(text: string, resourceId = '', bounds = '[0,0][100,50]'): string {
  return `<node text="${text}" resource-id="${resourceId}" class="android.widget.TextView" package="com.example" content-desc="" bounds="${bounds}" />`;
}

function fixture(reads: Array<string | 'fail'>, stepMs = 400): {
  dependencies: WaitForUiDependencies;
  sleeps: number[];
  readCount: () => number;
} {
  let time = 0;
  let index = 0;
  const sleeps: number[] = [];
  return {
    dependencies: {
      readHierarchy: async () => {
        const next = reads[Math.min(index, reads.length - 1)]!;
        index += 1;
        time += stepMs;
        return next === 'fail'
          ? fail('UI_HIERARCHY_UNAVAILABLE', 'dump', 1, '', 'could not get idle state')
          : ok({ xml: next });
      },
      now: () => time,
      sleep: async (ms) => {
        sleeps.push(ms);
        time += ms;
      }
    },
    sleeps,
    readCount: () => index
  };
}

describe('waitForUi', () => {
  it('returns the element and its center once it becomes visible', async () => {
    const test = fixture([hierarchy(node('Loading')), hierarchy(node('Ready', 'status', '[10,20][110,60]'))]);

    const result = await waitForUi({ text: 'Ready', pollIntervalMs: 200 }, test.dependencies);

    expect(result).toMatchObject({
      ok: true,
      state: 'visible',
      attempts: 2,
      element: { text: 'Ready', resourceId: 'status' },
      center: { x: 60, y: 40 }
    });
    expect(result.ok && result.xml).toContain('Ready');
    expect(test.sleeps).toEqual([200]);
  });

  it('waits for an element to disappear', async () => {
    const test = fixture([hierarchy(node('Spinner')), hierarchy(node('Spinner')), hierarchy(node('Done'))]);

    const result = await waitForUi({ text: 'Spinner', state: 'gone' }, test.dependencies);

    expect(result).toMatchObject({ ok: true, state: 'gone', attempts: 3, element: null, center: null });
  });

  it('does not treat an empty or unreadable hierarchy as gone', async () => {
    const test = fixture(['fail', hierarchy(), hierarchy(node('Other'))]);

    const result = await waitForUi({ text: 'Spinner', state: 'gone' }, test.dependencies);

    expect(result).toMatchObject({ ok: true, attempts: 3 });
  });

  it('retries transient dump failures until the element appears', async () => {
    const test = fixture(['fail', 'fail', hierarchy(node('Ready'))]);

    const result = await waitForUi({ text: 'Ready' }, test.dependencies);

    expect(result).toMatchObject({ ok: true, attempts: 3 });
  });

  it('times out with the last observation and never sleeps past the deadline', async () => {
    const test = fixture([hierarchy(node('Loading'))], 400);

    const result = await waitForUi({ text: 'Ready', timeoutMs: 2_000, pollIntervalMs: 500 }, test.dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_TIMEOUT', command: 'wait for ui' });
    expect(!result.ok && result.stderrTail).toContain('visible');
    expect(test.sleeps.every((ms) => ms > 0 && ms <= 500)).toBe(true);
    expect(test.readCount()).toBeGreaterThanOrEqual(2);
  });

  it('requires at least one selector before reading the screen', async () => {
    const test = fixture([hierarchy(node('Ready'))]);

    const result = await waitForUi({ text: '  ' }, test.dependencies);

    expect(result).toMatchObject({ ok: false, classification: 'COMMAND_FAILED' });
    expect(test.readCount()).toBe(0);
  });
});
