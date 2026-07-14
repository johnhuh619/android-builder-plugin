import { describe, expect, it, vi } from 'vitest';
import {
  handleCapturePerfettoTrace,
  handleInspectPerformanceProject,
  handleRunPerformanceSession,
  handleUpdatePerformanceBaseline
} from '../src/tools/performanceHandlers.js';

function payload(result: { content: [{ type: 'text'; text: string }] }): unknown {
  return JSON.parse(result.content[0].text);
}

describe('performance MCP handlers', () => {
  it('passes explicit cwd/device/output inputs to injected domain handlers without session-default fallback', async () => {
    const run = vi.fn(async (input) => ({ status: 'passed' as const, received: input }));
    const result = await handleRunPerformanceSession({
      cwd: '/project', deviceId: 'physical-1', outputDir: '/evidence', scenarioIds: ['cold-start']
    }, { run });

    expect(run).toHaveBeenCalledWith({ cwd: '/project', deviceId: 'physical-1', outputDir: '/evidence', scenarioIds: ['cold-start'] });
    expect(payload(result)).toMatchObject({ status: 'passed', received: { deviceId: 'physical-1' } });
  });

  it('keeps typed blocked and failed results intact when serializing inspection, capture, and update routes', async () => {
    const inspect = handleInspectPerformanceProject({ cwd: '/project' }, {
      inspect: () => ({ status: 'unsupported', nextActions: ['manual'] }) as never
    });
    const capture = await handleCapturePerfettoTrace({
      cwd: '/project', deviceId: 'physical-1', packageName: 'com.example', outputDir: '/evidence', durationMs: 1_000, sessionId: 'session'
    }, { capture: async () => ({ status: 'failed', reason: 'capture', failure: {} as never }) });
    const update = handleUpdatePerformanceBaseline({ cwd: '/project', summaryPath: '/evidence/summary.json' }, {
      updateBaseline: () => ({ status: 'manual_required', classification: 'PERFORMANCE_SETUP_CONFLICT', reason: 'manual', path: '/project/config', before: '{}', after: '{}', nextActions: [] })
    });

    expect(payload(inspect)).toMatchObject({ status: 'unsupported' });
    expect(payload(capture)).toMatchObject({ status: 'failed', reason: 'capture' });
    expect(payload(update)).toMatchObject({ status: 'manual_required', classification: 'PERFORMANCE_SETUP_CONFLICT' });
  });
});
