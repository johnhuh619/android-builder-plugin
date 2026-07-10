import { describe, expect, it } from 'vitest';
import { fail, maskSecrets, ok, tail } from '../src/shared/result.js';

describe('result helpers', () => {
  it('wraps success payloads', () => {
    expect(ok({ value: 1 })).toEqual({ ok: true, value: 1 });
  });

  it('wraps command failures with classification and command details', () => {
    const result = fail('NO_DEVICES', 'adb devices', 2, 'out', 'err');

    expect(result.ok).toBe(false);
    expect(result.classification).toBe('NO_DEVICES');
    expect(result.command).toBe('adb devices');
    expect(result.exitCode).toBe(2);
  });

  it('preserves UI reference stale failures', () => {
    expect(fail('UI_REFERENCE_STALE', 'tap ui ref', null, '', 'stale').classification).toBe(
      'UI_REFERENCE_STALE'
    );
  });

  it('masks secrets in failed command strings', () => {
    const result = fail(
      'COMMAND_FAILED',
      'curl -H "Authorization: Bearer secret-token" password=hunter2 token: abc123',
      1,
      '',
      ''
    );

    expect(result.command).toBe(
      'curl -H "Authorization: Bearer [REDACTED]" password=[REDACTED] token: [REDACTED]'
    );
  });

  it('returns the requested output tail', () => {
    expect(tail('abcdef', 3)).toBe('def');
  });

  it('masks common secret values', () => {
    const input = [
      'Authorization: Bearer abc.def.ghi',
      'Authorization Bearer no-colon-token',
      'password=supersecret',
      '--password "quoted split secret"',
      'password "quoted split secret"',
      'token: hidden-value',
      'token=plain',
      '--token=flagged',
      '--token split-secret',
      '--access-token access-split-secret',
      '--api-token "quoted split secret"',
      '--api-token api-split-secret',
      '--refresh-token refresh-split-secret',
      '--id-token id-split-secret',
      '--github-token github-split-secret',
      'api_token=api-secret',
      'accessToken=access-secret'
    ].join('\n');

    expect(maskSecrets(input)).toBe(
      [
        'Authorization: Bearer [REDACTED]',
        'Authorization Bearer [REDACTED]',
        'password=[REDACTED]',
        '--password [REDACTED]',
        'password [REDACTED]',
        'token: [REDACTED]',
        'token=[REDACTED]',
        '--token=[REDACTED]',
        '--token [REDACTED]',
        '--access-token [REDACTED]',
        '--api-token [REDACTED]',
        '--api-token [REDACTED]',
        '--refresh-token [REDACTED]',
        '--id-token [REDACTED]',
        '--github-token [REDACTED]',
        'api_token=[REDACTED]',
        'accessToken=[REDACTED]'
      ].join('\n')
    );
  });
});
