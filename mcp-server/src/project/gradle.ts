import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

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
const ROOT_MODULE_NAME = ':';

interface ModuleReference {
  name: string;
  path: string;
}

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

function stripGradleComments(contents: string): string {
  return contents.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function hasAppliedAndroidApplicationPlugin(contents: string): boolean {
  const pluginPatterns = [
    /\bid\s*(?:\(\s*["']com\.android\.application["']\s*\)|\s+["']com\.android\.application["'])/g,
    /\balias\s*\(\s*libs\.plugins\.android\.application\s*\)/g,
    /\bapply\s+plugin\s*:\s*["']com\.android\.application["']/g
  ];

  for (const pluginPattern of pluginPatterns) {
    let match: RegExpExecArray | null;
    while ((match = pluginPattern.exec(contents)) !== null) {
      const declaration = contents.slice(match.index).split(/[\r\n}]/, 1)[0] ?? '';
      if (!/\bapply\s+false\b/.test(declaration)) {
        return true;
      }
    }
  }

  return false;
}

function isAndroidApplicationBuild(buildContents: string): boolean {
  const uncommented = stripGradleComments(buildContents);

  return hasAppliedAndroidApplicationPlugin(uncommented);
}

function parseProjectDirMappings(contents: string): Map<string, string> {
  const uncommented = stripGradleComments(contents);
  const mappings = new Map<string, string>();
  const mappingPattern =
    /\bproject\s*\(\s*['"](:?[^'"]+)['"]\s*\)\s*\.\s*projectDir\s*=\s*file\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match: RegExpExecArray | null;

  while ((match = mappingPattern.exec(uncommented)) !== null) {
    mappings.set(normalizeModuleName(match[1] ?? ''), match[2] ?? '');
  }

  return mappings;
}

function settingsModuleReferences(root: string, settingsFile: string): ModuleReference[] {
  const settingsContents = readFileSync(settingsFile, 'utf8');
  const projectDirMappings = parseProjectDirMappings(settingsContents);

  return parseSettingsModules(settingsContents).map((name) => ({
    name,
    path: resolve(root, projectDirMappings.get(name) ?? moduleNameToPath(name))
  }));
}

function childModuleReferences(root: string): ModuleReference[] {
  return readdirSync(root)
    .filter((entry) => {
      const entryPath = join(root, entry);
      return statSync(entryPath).isDirectory();
    })
    .sort()
    .map((entry) => ({
      name: entry,
      path: join(root, entry)
    }));
}

function variantPathCandidates(variant: string): string[][] {
  const candidates = [[variant]];
  const segments = variant
    .replace(/([a-z0-9])([A-Z])/g, '$1/$2')
    .toLowerCase()
    .split('/')
    .filter(Boolean);

  if (segments.length > 0 && segments.join('/') !== variant) {
    candidates.push(segments);
  }

  return candidates;
}

function findApksRecursively(dir: string): string[] {
  const apks: string[] = [];

  for (const entry of readdirSync(dir)) {
    const entryPath = join(dir, entry);
    const entryStat = statSync(entryPath);

    if (entryStat.isDirectory()) {
      apks.push(...findApksRecursively(entryPath));
    } else if (entry.toLowerCase().endsWith('.apk')) {
      apks.push(entryPath);
    }
  }

  return apks;
}

export function findGradleRoot(startCwd: string): string {
  let current = resolve(startCwd);
  let nearestBuildRoot: string | null = null;

  while (true) {
    if (firstExistingFile(current, SETTINGS_FILES)) {
      return current;
    }

    if (!nearestBuildRoot && firstExistingFile(current, BUILD_FILES)) {
      nearestBuildRoot = current;
    }

    const parent = dirname(current);
    if (parent === current) {
      return nearestBuildRoot ?? resolve(startCwd);
    }

    current = parent;
  }
}

export function findSettingsFile(root: string): string | null {
  return firstExistingFile(resolve(root), SETTINGS_FILES);
}

export function parseSettingsModules(contents: string): string[] {
  const uncommented = stripGradleComments(contents);
  const modules = new Set<string>();
  const includePattern = /\binclude\s*(?:\(([^)]*)\)|([^\r\n]+))/g;
  let includeMatch: RegExpExecArray | null;

  while ((includeMatch = includePattern.exec(uncommented)) !== null) {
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
  const uncommented = stripGradleComments(buildContents);
  const ids = new Set<string>();
  const patterns = [/applicationId\s*=\s*["']([^"']+)["']/g, /applicationId\s+["']([^"']+)["']/g];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(uncommented)) !== null) {
      ids.add(match[1] ?? '');
    }
  }

  return [...ids].filter(Boolean).sort();
}

export function detectAndroidModules(root: string): AndroidModule[] {
  const gradleRoot = resolve(root);
  const settingsFile = findSettingsFile(gradleRoot);
  const moduleReferences = [
    { name: ROOT_MODULE_NAME, path: gradleRoot },
    ...(settingsFile ? settingsModuleReferences(gradleRoot, settingsFile) : childModuleReferences(gradleRoot))
  ];
  const modules: AndroidModule[] = [];

  for (const moduleReference of moduleReferences) {
    const modulePath = moduleReference.path;
    const buildFile = firstExistingFile(modulePath, BUILD_FILES);
    if (!buildFile) {
      continue;
    }

    const buildContents = readFileSync(buildFile, 'utf8');
    if (!isAndroidApplicationBuild(buildContents)) {
      continue;
    }

    modules.push({
      name: moduleReference.name,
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
  const gradleRoot = resolve(root);
  const normalizedModuleName = normalizeModuleName(moduleName);
  const settingsFile = findSettingsFile(gradleRoot);
  const projectDirMappings = settingsFile ? parseProjectDirMappings(readFileSync(settingsFile, 'utf8')) : new Map<string, string>();
  const modulePath = resolve(gradleRoot, projectDirMappings.get(normalizedModuleName) ?? moduleNameToPath(normalizedModuleName));
  const apkRoot = join(modulePath, 'build', 'outputs', 'apk');

  if (!existsSync(apkRoot)) {
    return [];
  }

  const candidates = variantPathCandidates(variant);

  return findApksRecursively(apkRoot)
    .filter((apkPath) => {
      const relativeDir = dirname(relative(apkRoot, apkPath));
      const relativeParts = relativeDir === '' ? [] : relativeDir.split(sep);

      return candidates.some(
        (candidate) =>
          candidate.length === relativeParts.length &&
          candidate.every((candidatePart, index) => candidatePart.toLowerCase() === relativeParts[index]?.toLowerCase())
      );
    })
    .sort();
}

export function gradleTaskForModule(module: string | undefined, task: string): string {
  const normalizedModule = module?.trim();

  if (!normalizedModule || normalizedModule === ':') {
    return task;
  }

  const projectPath = normalizedModule
    .split(/[:/\\]+/)
    .filter((part) => part.length > 0)
    .join(':');

  return projectPath ? `:${projectPath}:${task}` : task;
}
