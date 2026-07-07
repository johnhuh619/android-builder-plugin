import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface AndroidModule {
  name: string;
  path: string;
  buildFile: string;
  applicationIds: string[];
}

export interface DetectedProject {
  gradleRoot: string;
  settingsFile: string | null;
  gradleExecutable: string;
  appModules: AndroidModule[];
}

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'] as const;
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'] as const;

function firstExistingFile(dir: string, names: readonly string[]): string | null {
  for (const name of names) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

function moduleNameToPath(name: string): string {
  return name.split('/').join('/');
}

function normalizeModuleName(moduleName: string): string {
  return moduleName.trim().replace(/^:+/, '').replaceAll(':', '/');
}

export function findGradleRoot(startCwd: string): string {
  let current = resolve(startCwd);

  while (true) {
    if (firstExistingFile(current, SETTINGS_FILES) || firstExistingFile(current, BUILD_FILES)) {
      return current;
    }

    const parent = dirname(current);
    if (parent === current) {
      return resolve(startCwd);
    }

    current = parent;
  }
}

export function findSettingsFile(root: string): string | null {
  return firstExistingFile(resolve(root), SETTINGS_FILES);
}

export function parseSettingsModules(contents: string): string[] {
  const modules = new Set<string>();
  const includePattern = /\binclude\s*(?:\(([^)]*)\)|([^\r\n]+))/g;
  let includeMatch: RegExpExecArray | null;

  while ((includeMatch = includePattern.exec(contents)) !== null) {
    const includeArgs = includeMatch[1] ?? includeMatch[2] ?? '';
    const modulePattern = /['"](:?[^'"]+)['"]/g;
    let moduleMatch: RegExpExecArray | null;

    while ((moduleMatch = modulePattern.exec(includeArgs)) !== null) {
      const normalized = normalizeModuleName(moduleMatch[1] ?? '');
      if (normalized.length > 0) {
        modules.add(normalized);
      }
    }
  }

  return [...modules].sort();
}

export function gradleExecutable(root: string): string {
  const resolvedRoot = resolve(root);
  const windowsWrapper = join(resolvedRoot, 'gradlew.bat');
  const unixWrapper = join(resolvedRoot, 'gradlew');

  if (process.platform === 'win32') {
    if (existsSync(windowsWrapper)) {
      return windowsWrapper;
    }
    if (existsSync(unixWrapper)) {
      return unixWrapper;
    }
  } else {
    if (existsSync(unixWrapper)) {
      return unixWrapper;
    }
    if (existsSync(windowsWrapper)) {
      return windowsWrapper;
    }
  }

  return 'gradle';
}

export function inferApplicationIds(buildContents: string): string[] {
  const ids = new Set<string>();
  const patterns = [/applicationId\s*=\s*["']([^"']+)["']/g, /applicationId\s+["']([^"']+)["']/g];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(buildContents)) !== null) {
      ids.add(match[1] ?? '');
    }
  }

  return [...ids].filter(Boolean).sort();
}

export function detectAndroidModules(root: string): AndroidModule[] {
  const gradleRoot = resolve(root);
  const settingsFile = findSettingsFile(gradleRoot);
  const moduleNames = settingsFile
    ? parseSettingsModules(readFileSync(settingsFile, 'utf8'))
    : readdirSync(gradleRoot)
        .filter((entry) => {
          const entryPath = join(gradleRoot, entry);
          return statSync(entryPath).isDirectory();
        })
        .sort();
  const modules: AndroidModule[] = [];

  for (const moduleName of moduleNames) {
    const modulePath = join(gradleRoot, moduleNameToPath(moduleName));
    const buildFile = firstExistingFile(modulePath, BUILD_FILES);
    if (!buildFile) {
      continue;
    }

    const buildContents = readFileSync(buildFile, 'utf8');
    if (!buildContents.includes('com.android.application')) {
      continue;
    }

    modules.push({
      name: moduleName,
      path: modulePath,
      buildFile,
      applicationIds: inferApplicationIds(buildContents)
    });
  }

  return modules.sort((left, right) => left.name.localeCompare(right.name));
}

export function detectProject(cwd: string): DetectedProject {
  const gradleRoot = findGradleRoot(cwd);

  return {
    gradleRoot,
    settingsFile: findSettingsFile(gradleRoot),
    gradleExecutable: gradleExecutable(gradleRoot),
    appModules: detectAndroidModules(gradleRoot)
  };
}

export function findApks(root: string, moduleName: string, variant = 'debug'): string[] {
  const apkDir = join(resolve(root), moduleNameToPath(normalizeModuleName(moduleName)), 'build', 'outputs', 'apk', variant);

  if (!existsSync(apkDir)) {
    return [];
  }

  return readdirSync(apkDir)
    .filter((entry) => entry.toLowerCase().endsWith('.apk'))
    .map((entry) => join(apkDir, entry))
    .sort();
}
