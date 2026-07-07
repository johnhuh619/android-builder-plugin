import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectProject, findApks, parseSettingsModules } from '../src/project/gradle.js';

async function createAndroidFixture(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'android-gradle-project-'));

  await mkdir(join(root, 'app', 'build', 'outputs', 'apk', 'debug'), { recursive: true });
  await writeFile(join(root, 'settings.gradle.kts'), 'pluginManagement {}\ninclude(":app")\n', 'utf8');
  await writeFile(join(root, 'gradlew.bat'), '@echo off\r\n', 'utf8');
  await writeFile(
    join(root, 'app', 'build.gradle.kts'),
    [
      'plugins {',
      '  id("com.android.application")',
      '}',
      '',
      'android {',
      '  namespace = "com.example.demo"',
      '  defaultConfig {',
      '    applicationId = "com.example.demo"',
      '  }',
      '}'
    ].join('\n'),
    'utf8'
  );
  await writeFile(join(root, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), '', 'utf8');

  return root;
}

describe('Gradle project detection', () => {
  it('parses included settings modules', () => {
    expect(parseSettingsModules('include(":app", ":feature")\ninclude(":wear")')).toEqual([
      'app',
      'feature',
      'wear'
    ]);
  });

  it('detects Android application modules and Gradle launchers', async () => {
    const root = await createAndroidFixture();

    try {
      const project = await detectProject(root);

      expect(project.gradleRoot).toBe(root);
      expect(project.gradleExecutable.endsWith('gradlew.bat')).toBe(true);
      expect(project.appModules).toHaveLength(1);
      expect(project.appModules[0]?.name).toBe('app');
      expect(project.appModules[0]?.applicationIds).toEqual(['com.example.demo']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('keeps nested module names normalized with path separators', async () => {
    const root = await mkdtemp(join(tmpdir(), 'android-gradle-project-'));

    try {
      await mkdir(join(root, 'feature', 'chat'), { recursive: true });
      await writeFile(join(root, 'settings.gradle.kts'), 'include(":feature:chat")\n', 'utf8');
      await writeFile(
        join(root, 'feature', 'chat', 'build.gradle.kts'),
        'plugins { id("com.android.application") }\nandroid { defaultConfig { applicationId "com.example.chat" } }\n',
        'utf8'
      );

      const project = await detectProject(root);

      expect(project.appModules[0]?.name).toBe('feature/chat');
      expect(project.appModules[0]?.applicationIds).toEqual(['com.example.chat']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('finds APKs for a module variant', async () => {
    const root = await createAndroidFixture();

    try {
      const apks = await findApks(root, 'app', 'debug');

      expect(apks).toHaveLength(1);
      expect(apks[0]?.endsWith(join('app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
