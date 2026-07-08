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

  it('detects a root Android application project without settings', async () => {
    const root = await mkdtemp(join(tmpdir(), 'android-gradle-project-'));

    try {
      await mkdir(join(root, 'build', 'outputs', 'apk', 'debug'), { recursive: true });
      await writeFile(
        join(root, 'build.gradle.kts'),
        [
          'plugins {',
          '  id("com.android.application")',
          '}',
          '',
          'android {',
          '  namespace = "com.example.root"',
          '  defaultConfig {',
          '    applicationId = "com.example.root"',
          '  }',
          '}'
        ].join('\n'),
        'utf8'
      );
      await writeFile(join(root, 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), '', 'utf8');

      const project = await detectProject(root);
      const apks = await findApks(root, ':', 'debug');

      expect(project.gradleRoot).toBe(root);
      expect(project.settingsFile).toBeNull();
      expect(project.appModules).toHaveLength(1);
      expect(project.appModules[0]?.name).toBe(':');
      expect(project.appModules[0]?.path).toBe(root);
      expect(project.appModules[0]?.applicationIds).toEqual(['com.example.root']);
      expect(apks).toHaveLength(1);
      expect(apks[0]?.endsWith(join('build', 'outputs', 'apk', 'debug', 'app-debug.apk'))).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('prefers ancestor settings files over module build files', async () => {
    const root = await createAndroidFixture();

    try {
      const project = await detectProject(join(root, 'app'));

      expect(project.gradleRoot).toBe(root);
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

  it('finds flavored APKs for camel-case variant names', async () => {
    const root = await createAndroidFixture();

    try {
      await mkdir(join(root, 'app', 'build', 'outputs', 'apk', 'free', 'debug'), { recursive: true });
      await writeFile(
        join(root, 'app', 'build', 'outputs', 'apk', 'free', 'debug', 'app-free-debug.apk'),
        '',
        'utf8'
      );

      const debugApks = await findApks(root, 'app', 'debug');
      const freeDebugApks = await findApks(root, 'app', 'freeDebug');

      expect(debugApks).toHaveLength(1);
      expect(debugApks[0]?.endsWith(join('app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'))).toBe(true);
      expect(freeDebugApks).toHaveLength(1);
      expect(freeDebugApks[0]?.endsWith(join('app', 'build', 'outputs', 'apk', 'free', 'debug', 'app-free-debug.apk'))).toBe(
        true
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('detects version-catalog Android application aliases without matching comments', async () => {
    const root = await mkdtemp(join(tmpdir(), 'android-gradle-project-'));

    try {
      await mkdir(join(root, 'app'), { recursive: true });
      await mkdir(join(root, 'library'), { recursive: true });
      await writeFile(join(root, 'settings.gradle.kts'), 'include(":app", ":library")\n', 'utf8');
      await writeFile(
        join(root, 'app', 'build.gradle.kts'),
        [
          'plugins {',
          '  alias(libs.plugins.android.application)',
          '}',
          '',
          'android {',
          '  defaultConfig {',
          '    applicationId = "com.example.alias"',
          '  }',
          '}'
        ].join('\n'),
        'utf8'
      );
      await writeFile(
        join(root, 'library', 'build.gradle.kts'),
        [
          'plugins {',
          '  id("java-library")',
          '}',
          '',
          '// id("com.android.application")'
        ].join('\n'),
        'utf8'
      );

      const project = await detectProject(root);

      expect(project.appModules).toHaveLength(1);
      expect(project.appModules[0]?.name).toBe('app');
      expect(project.appModules[0]?.applicationIds).toEqual(['com.example.alias']);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('detects legacy Groovy Android application plugin declarations without matching comments', async () => {
    const root = await mkdtemp(join(tmpdir(), 'android-gradle-project-'));

    try {
      await mkdir(join(root, 'app'), { recursive: true });
      await mkdir(join(root, 'library'), { recursive: true });
      await writeFile(join(root, 'settings.gradle'), 'include ":app", ":library"\n', 'utf8');
      await writeFile(
        join(root, 'app', 'build.gradle'),
        [
          "apply plugin: 'com.android.application'",
          '',
          'android {',
          '  defaultConfig {',
          "    applicationId 'com.example.legacy'",
          '  }',
          '}'
        ].join('\n'),
        'utf8'
      );
      await writeFile(
        join(root, 'library', 'build.gradle'),
        [
          "apply plugin: 'java-library'",
          '',
          "// apply plugin: 'com.android.application'",
          'android { defaultConfig { applicationId "com.example.library" } }'
        ].join('\n'),
        'utf8'
      );

      const project = await detectProject(root);

      expect(project.appModules).toHaveLength(1);
      expect(project.appModules[0]?.name).toBe('app');
      expect(project.appModules[0]?.applicationIds).toEqual(['com.example.legacy']);
      expect(project.appModules.map((module) => module.name)).not.toContain('library');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores root Android application plugin declarations with apply false', async () => {
    const root = await mkdtemp(join(tmpdir(), 'android-gradle-project-'));

    try {
      await mkdir(join(root, 'app'), { recursive: true });
      await writeFile(join(root, 'settings.gradle.kts'), 'include(":app")\n', 'utf8');
      await writeFile(
        join(root, 'build.gradle.kts'),
        [
          'plugins {',
          '  id("com.android.application") version "8.5.0" apply false',
          '  alias(libs.plugins.android.application) apply false',
          '}'
        ].join('\n'),
        'utf8'
      );
      await writeFile(
        join(root, 'app', 'build.gradle.kts'),
        [
          'plugins {',
          '  id("com.android.application")',
          '}',
          '',
          'android {',
          '  defaultConfig {',
          '    applicationId = "com.example.realapp"',
          '  }',
          '}'
        ].join('\n'),
        'utf8'
      );

      const project = await detectProject(root);

      expect(project.appModules).toHaveLength(1);
      expect(project.appModules[0]?.name).toBe('app');
      expect(project.appModules[0]?.applicationIds).toEqual(['com.example.realapp']);
      expect(project.appModules.map((module) => module.name)).not.toContain(':');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('uses projectDir remappings for included modules', async () => {
    const root = await mkdtemp(join(tmpdir(), 'android-gradle-project-'));

    try {
      await mkdir(join(root, 'modules', 'wear', 'build', 'outputs', 'apk', 'debug'), { recursive: true });
      await writeFile(
        join(root, 'settings.gradle.kts'),
        [
          'include(":wear")',
          '// include(":old")',
          'project(":wear").projectDir = file("modules/wear")',
          '// project(":old").projectDir = file("modules/old")'
        ].join('\n'),
        'utf8'
      );
      await writeFile(
        join(root, 'modules', 'wear', 'build.gradle.kts'),
        [
          'plugins { id("com.android.application") }',
          'android {',
          '  defaultConfig {',
          '    // applicationId = "com.old"',
          '    applicationId = "com.example.wear"',
          '  }',
          '}'
        ].join('\n'),
        'utf8'
      );
      await mkdir(join(root, 'modules', 'old'), { recursive: true });
      await writeFile(
        join(root, 'modules', 'old', 'build.gradle.kts'),
        'plugins { id("com.android.application") }\nandroid { defaultConfig { applicationId = "com.old" } }\n',
        'utf8'
      );
      await writeFile(join(root, 'modules', 'wear', 'build', 'outputs', 'apk', 'debug', 'wear-debug.apk'), '', 'utf8');

      const project = await detectProject(root);
      const apks = await findApks(root, 'wear', 'debug');

      expect(project.appModules).toHaveLength(1);
      expect(project.appModules[0]?.name).toBe('wear');
      expect(project.appModules[0]?.path.endsWith(join('modules', 'wear'))).toBe(true);
      expect(project.appModules[0]?.applicationIds).toEqual(['com.example.wear']);
      expect(project.appModules.map((module) => module.name)).not.toContain('old');
      expect(apks).toHaveLength(1);
      expect(apks[0]?.endsWith(join('modules', 'wear', 'build', 'outputs', 'apk', 'debug', 'wear-debug.apk'))).toBe(
        true
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
