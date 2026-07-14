import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(process.cwd(), '..');
const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');

describe('Phase 3A performance public documentation', () => {
  it('publishes one conservative performance-audit skill with every focused reference', () => {
    const skill = read('skills/android-performance-audit/SKILL.md');
    for (const reference of [
      'configuration.md', 'benchmark-setup.md', 'device-qualification.md', 'perfetto.md', 'baselines.md', 'failures-and-recovery.md', 'verification.md'
    ]) {
      expect(skill).toContain(`references/${reference}`);
      expect(existsSync(resolve(root, 'skills/android-performance-audit/references', reference))).toBe(true);
    }
    for (const tool of [
      'inspect_performance_project', 'plan_performance_setup', 'apply_performance_setup',
      'run_performance_session', 'capture_perfetto_trace', 'update_performance_baseline'
    ]) expect(skill).toContain(`\`${tool}\``);
    expect(skill.toLowerCase()).toContain('physical device');
    expect(skill.toLowerCase()).toContain('emulator');
    expect(skill.toLowerCase()).toContain('does not perform automated root-cause analysis');
  });

  it('keeps README and plugin discovery wording aligned with the conservative performance boundary', () => {
    const readme = read('README.md');
    const manifest = JSON.parse(read('.codex-plugin/plugin.json')) as { keywords: string[]; description: string };
    expect(readme).toContain('## Phase 3A Performance');
    expect(readme).toContain('docs/performance/2026-07-14-phase3a-acceptance.md');
    expect(readme).toContain('docs/performance/2026-07-14-phase3a-cognitive-debt.md');
    expect(readme.toLowerCase()).toContain('physical device');
    expect(readme.toLowerCase()).toContain('emulator');
    expect(manifest.keywords).toEqual(expect.arrayContaining(['performance', 'macrobenchmark', 'baseline-profile', 'perfetto']));
    expect(manifest.description.toLowerCase()).toContain('performance');
  });
});
