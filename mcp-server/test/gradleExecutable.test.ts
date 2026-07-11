import { describe, expect, it } from 'vitest';
import { resolveGradleExecutable } from '../src/shared/gradleExecutable.js';

describe('resolveGradleExecutable', () => {
  it('uses bare Gradle when inherited POSIX PATH contains it', () => {
    const paths = new Set(['/Users/tester/.asdf/shims/gradle']);

    expect(resolveGradleExecutable({
      env: { PATH: '/Users/tester/.asdf/shims:/usr/bin' },
      pathExists: (path) => paths.has(path),
      platform: 'darwin'
    })).toBe('gradle');
  });

  it('uses the absolute Homebrew fallback when Gradle is outside PATH', () => {
    const paths = new Set(['/opt/homebrew/bin/gradle']);

    expect(resolveGradleExecutable({
      env: { PATH: '/usr/bin' },
      pathExists: (path) => paths.has(path),
      platform: 'darwin'
    })).toBe('/opt/homebrew/bin/gradle');
  });

  it('resolves a Windows Gradle batch launcher from case-insensitive Path', () => {
    const gradle = 'C:\\Gradle\\bin\\gradle.bat';
    const paths = new Set([gradle]);

    expect(resolveGradleExecutable({
      env: { Path: 'C:\\Gradle\\bin;C:\\Windows' },
      pathExists: (path) => paths.has(path),
      platform: 'win32'
    })).toBe(gradle);
  });
});
