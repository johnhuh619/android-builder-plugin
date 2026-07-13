import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  type BigIntStats
} from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const PERFORMANCE_BENCHMARK_MODULE = ':performance-benchmark' as const;
export const PERFORMANCE_SETUP_MARKER = 'androidbuildmcp:performance-setup:v1' as const;

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'] as const;
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'] as const;
const WRAPPER_PROPERTIES = join('gradle', 'wrapper', 'gradle-wrapper.properties');
const CATALOG_PATH = join('gradle', 'libs.versions.toml');
const PERFORMANCE_CONFIG_PATH = join('.android-performance', 'config.json');
const MAX_TEXT_FILE_BYTES = 4 * 1024 * 1024;

export type GradleDsl = 'kts' | 'groovy';
export type PerformancePathKind = 'file' | 'directory';

export interface ExistingPerformancePathSnapshot {
  readonly path: string;
  readonly exists: true;
  readonly kind: PerformancePathKind;
  readonly dev: string;
  readonly ino: string;
  readonly mode: number;
  readonly size: number;
  readonly sha256: string | null;
}

export interface MissingPerformancePathSnapshot {
  readonly path: string;
  readonly exists: false;
}

export type PerformancePathSnapshot = ExistingPerformancePathSnapshot | MissingPerformancePathSnapshot;

export interface StaticGradleBlock {
  readonly name: string;
  readonly start: number;
  readonly bodyStart: number;
  readonly bodyEnd: number;
  readonly end: number;
}

export interface GradlePluginDeclaration {
  readonly id: string | null;
  readonly alias: string | null;
  readonly version: string | null;
  readonly applyFalse: boolean;
}

export interface GradleDependencyDeclaration {
  readonly configuration: string;
  readonly projectPath: string | null;
}

export interface InspectedGradleFile {
  readonly snapshot: ExistingPerformancePathSnapshot;
  readonly dsl: GradleDsl;
  readonly source: string;
  readonly blocks: readonly StaticGradleBlock[];
  readonly plugins: readonly GradlePluginDeclaration[];
  readonly dependencies: readonly GradleDependencyDeclaration[];
}

export interface StrictGradleModule {
  readonly projectPath: string;
  readonly directory: ExistingPerformancePathSnapshot;
  readonly build: InspectedGradleFile;
  readonly dsl: GradleDsl;
}

export type GradleLayoutCompatibility =
  | {
      readonly state: 'supported_layout';
      readonly gradleVersion: '9.1.0';
      readonly agpVersion: '9.0.1';
      readonly requiredJdk: 17;
      readonly runtimeJdk: 'not_inspected';
      readonly macrobenchmarkVersion: '1.5.0-alpha07';
      readonly baselineProfilePluginVersion: '1.5.0-alpha07';
      readonly profileInstallerVersion: '1.4.1';
    }
  | {
      readonly state: 'unsupported';
      readonly gradleVersion: string | null;
      readonly agpVersion: string | null;
      readonly reason: string;
    };

export interface AcceptedPerformanceGradleInspection {
  readonly state: 'accepted';
  readonly projectRoot: ExistingPerformancePathSnapshot;
  readonly settings: InspectedGradleFile;
  readonly rootBuild: InspectedGradleFile;
  readonly wrapper: ExistingPerformancePathSnapshot;
  readonly target: StrictGradleModule;
  readonly includedModules: readonly string[];
  readonly moduleDirectories: readonly {
    readonly projectPath: string;
    readonly directory: PerformancePathSnapshot;
  }[];
  readonly compatibility: GradleLayoutCompatibility;
  readonly snapshots: readonly PerformancePathSnapshot[];
}

export interface RejectedPerformanceGradleInspection {
  readonly state: 'rejected';
  readonly code: string;
  readonly message: string;
  readonly snapshots: readonly PerformancePathSnapshot[];
}

export type StrictGradleInspection = AcceptedPerformanceGradleInspection | RejectedPerformanceGradleInspection;

export type StaticGradleBlockScan =
  | { readonly ok: true; readonly blocks: readonly StaticGradleBlock[] }
  | { readonly ok: false; readonly reason: string };

export interface ReadPerformancePathTextResult {
  readonly snapshot: PerformancePathSnapshot;
  readonly text: string | null;
}

interface GradleToken {
  readonly kind: 'identifier' | 'string' | 'symbol' | 'newline';
  readonly value: string;
  readonly start: number;
  readonly end: number;
  readonly interpolated: boolean;
}

interface InternalGradleBlock extends StaticGradleBlock {
  readonly depth: number;
  readonly nameIndex: number;
  readonly openIndex: number;
  readonly closeIndex: number;
}

interface LexedGradleSource {
  readonly tokens: readonly GradleToken[];
  readonly blocks: readonly InternalGradleBlock[];
}

interface SettingsLayout {
  readonly includedModules: readonly string[];
  readonly projectDirectories: ReadonlyMap<string, string>;
}

class PerformanceGradleError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function snapshotPerformancePath(projectRoot: string, candidate: string): PerformancePathSnapshot {
  const root = resolve(projectRoot);
  const path = assertContainedPath(root, candidate);
  const existing = inspectPathWithoutFollowingLinks(root, path);

  if (existing === null) {
    return freezeSnapshot({ path, exists: false });
  }

  if (existing.isDirectory()) {
    return freezeSnapshot(snapshotFromStats(path, existing, 'directory', null));
  }

  if (!existing.isFile()) {
    throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Refusing non-regular path: ${path}`);
  }

  const read = readExistingRegularFile(path, existing);
  return freezeSnapshot(snapshotFromStats(path, read.stats, 'file', sha256(read.buffer)));
}

export function readPerformancePathText(projectRoot: string, candidate: string): ReadPerformancePathTextResult {
  const root = resolve(projectRoot);
  const path = assertContainedPath(root, candidate);
  const existing = inspectPathWithoutFollowingLinks(root, path);

  if (existing === null) {
    return Object.freeze({ snapshot: freezeSnapshot({ path, exists: false }), text: null });
  }
  if (!existing.isFile()) {
    throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected a regular file: ${path}`);
  }

  const read = readExistingRegularFile(path, existing);
  const snapshot = freezeSnapshot(snapshotFromStats(path, read.stats, 'file', sha256(read.buffer)));
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(read.buffer);
  } catch {
    throw new PerformanceGradleError('INVALID_TEXT', `Refusing non-UTF-8 Gradle source: ${path}`);
  }
  if (text.includes('\u0000')) {
    throw new PerformanceGradleError('INVALID_TEXT', `Refusing NUL-containing Gradle source: ${path}`);
  }
  return Object.freeze({ snapshot, text });
}

export function scanStaticGradleBlocks(source: string): StaticGradleBlockScan {
  try {
    const lexed = lexGradle(source);
    const blocks = namedTopLevelBlocks(lexed, ['plugins', 'dependencies']);
    for (const name of ['plugins', 'dependencies'] as const) {
      const matching = blocks.filter((block) => block.name === name);
      if (matching.length > 1) {
        return { ok: false, reason: `Expected exactly one ${name} block, found ${matching.length}.` };
      }
      if (matching.length === 1) {
        if (name === 'plugins') {
          parseStaticPlugins(lexed.tokens.slice(matching[0]!.openIndex + 1, matching[0]!.closeIndex));
        } else {
          parseStaticDependencies(lexed.tokens.slice(matching[0]!.openIndex + 1, matching[0]!.closeIndex));
        }
      }
    }
    return { ok: true, blocks: freezeArray(blocks.map(publicBlock)) };
  } catch (error: unknown) {
    return { ok: false, reason: errorMessage(error) };
  }
}

export function inspectPerformanceGradle(input: {
  readonly cwd: string;
  readonly targetModule?: string;
}): StrictGradleInspection {
  const root = resolve(input.cwd);
  const snapshots: PerformancePathSnapshot[] = [];

  try {
    const rootSnapshot = snapshotPerformancePath(root, root);
    snapshots.push(rootSnapshot);
    if (!rootSnapshot.exists || rootSnapshot.kind !== 'directory') {
      throw new PerformanceGradleError('INVALID_PROJECT_ROOT', `Expected a project directory: ${root}`);
    }

    const settings = inspectExactlyOneDslFile(root, SETTINGS_FILES, snapshots, 'settings');
    const rootBuild = inspectExactlyOneDslFile(root, BUILD_FILES, snapshots, 'root build');
    const wrapper = requireRegularFile(root, join(root, WRAPPER_PROPERTIES), snapshots, 'MISSING_GRADLE_WRAPPER');
    const wrapperText = readPerformancePathText(root, wrapper.path);
    if (wrapperText.text === null) {
      throw new PerformanceGradleError('MISSING_GRADLE_WRAPPER', `Missing Gradle wrapper properties: ${wrapper.path}`);
    }
    snapshots.push(wrapperText.snapshot);
    const gradleVersion = parseWrapperVersion(wrapperText.text);

    const settingsFile = inspectGradleFile(root, settings.path);
    const rootBuildFile = inspectGradleFile(root, rootBuild.path);
    const settingsLayout = parseStaticSettings(settingsFile);
    const rootAgp = resolveRootAgp(root, rootBuildFile, snapshots);

    const moduleDirectories = settingsLayout.includedModules.map((projectPath) => {
      const directoryPath = resolveModuleDirectory(root, projectPath, settingsLayout.projectDirectories);
      const directory = snapshotPerformancePath(root, directoryPath);
      snapshots.push(directory);
      return Object.freeze({ projectPath, directory });
    });

    const targetPath = chooseTargetModule(root, input.targetModule, settingsLayout, moduleDirectories, snapshots);
    const targetDirectory = moduleDirectories.find((module) => module.projectPath === targetPath)?.directory;
    if (targetDirectory === undefined || !targetDirectory.exists || targetDirectory.kind !== 'directory') {
      throw new PerformanceGradleError('TARGET_MODULE_MISSING', `Target module directory is missing: ${targetPath}`);
    }
    const targetBuild = inspectExactlyOneDslFile(root, BUILD_FILES, snapshots, `target build for ${targetPath}`, targetDirectory.path);
    const targetBuildFile = inspectGradleFile(root, targetBuild.path);
    if (!hasAndroidApplicationPlugin(targetBuildFile.plugins)) {
      throw new PerformanceGradleError('TARGET_IS_NOT_ANDROID_APP', `Target module is not a static Android application: ${targetPath}`);
    }
    requireExactlyOneNamedBlock(targetBuildFile, 'plugins', `target plugins for ${targetPath}`);
    requireExactlyOneNamedBlock(targetBuildFile, 'dependencies', `target dependencies for ${targetPath}`);

    const benchmarkDirectory = moduleDirectories.find((module) => module.projectPath === PERFORMANCE_BENCHMARK_MODULE)?.directory;
    if (benchmarkDirectory !== undefined) {
      snapshots.push(benchmarkDirectory);
    } else {
      snapshots.push(snapshotPerformancePath(root, join(root, 'performance-benchmark')));
    }
    snapshots.push(snapshotPerformancePath(root, join(root, PERFORMANCE_CONFIG_PATH)));

    const compatibility = compatibilityFor(gradleVersion, rootAgp);
    return freezeAccepted({
      state: 'accepted',
      projectRoot: rootSnapshot,
      settings: settingsFile,
      rootBuild: rootBuildFile,
      wrapper,
      target: Object.freeze({
        projectPath: targetPath,
        directory: targetDirectory,
        build: targetBuildFile,
        dsl: targetBuildFile.dsl
      }),
      includedModules: freezeArray([...settingsLayout.includedModules]),
      moduleDirectories: freezeArray(moduleDirectories),
      compatibility,
      snapshots: uniqueSnapshots(snapshots)
    });
  } catch (error: unknown) {
    const failure = normalizeInspectionError(error, root);
    return freezeRejected({
      state: 'rejected',
      code: failure.code,
      message: failure.message,
      snapshots: uniqueSnapshots(snapshots)
    });
  }
}

export function inspectStaticGradleFile(projectRoot: string, path: string): InspectedGradleFile {
  return inspectGradleFile(resolve(projectRoot), resolve(path));
}

export function literalGradleProperty(
  file: InspectedGradleFile,
  blockName: string,
  propertyName: string
): string | null {
  const lexed = lexGradle(file.source);
  const matching = lexed.blocks.filter((block) => block.name === blockName && block.depth === 0);
  if (matching.length !== 1) {
    return null;
  }
  const body = lexed.tokens.slice(matching[0]!.openIndex + 1, matching[0]!.closeIndex);
  const values: string[] = [];
  let depth = 0;
  for (let index = 0; index < body.length; index += 1) {
    const token = body[index];
    if (token?.value === '{') {
      depth += 1;
      continue;
    }
    if (token?.value === '}') {
      depth -= 1;
      continue;
    }
    if (depth !== 0 || token?.kind !== 'identifier' || token.value !== propertyName) {
      continue;
    }
    let valueIndex = index + 1;
    if (body[valueIndex]?.value === '=') {
      valueIndex += 1;
    }
    const value = body[valueIndex];
    if (value?.kind !== 'string' || value.interpolated) {
      return null;
    }
    const terminator = body[valueIndex + 1];
    if (terminator !== undefined && terminator.kind !== 'newline' && terminator.value !== ';') {
      return null;
    }
    values.push(value.value);
  }
  return values.length === 1 ? values[0] ?? null : null;
}

function inspectExactlyOneDslFile(
  root: string,
  names: readonly string[],
  snapshots: PerformancePathSnapshot[],
  label: string,
  directory = root
): ExistingPerformancePathSnapshot {
  const candidates = names.map((name) => snapshotPerformancePath(root, join(directory, name)));
  snapshots.push(...candidates);
  const existing = candidates.filter((candidate): candidate is ExistingPerformancePathSnapshot => candidate.exists);
  if (existing.length === 0) {
    if (label === 'settings') {
      throw new PerformanceGradleError('ROOT_APP_UNSUPPORTED', 'A performance project must have exactly one settings.gradle[.kts] file.');
    }
    throw new PerformanceGradleError('MISSING_GRADLE_FILE', `Missing ${label} Gradle file.`);
  }
  if (existing.length !== 1) {
    throw new PerformanceGradleError('AMBIGUOUS_GRADLE_FILES', `Expected exactly one ${label} Gradle DSL file.`);
  }
  const selected = existing[0]!;
  if (selected.kind !== 'file') {
    throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected a regular ${label} file: ${selected.path}`);
  }
  return selected;
}

function requireRegularFile(
  root: string,
  path: string,
  snapshots: PerformancePathSnapshot[],
  missingCode: string
): ExistingPerformancePathSnapshot {
  const snapshot = snapshotPerformancePath(root, path);
  snapshots.push(snapshot);
  if (!snapshot.exists) {
    throw new PerformanceGradleError(missingCode, `Missing required file: ${path}`);
  }
  if (snapshot.kind !== 'file') {
    throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected a regular file: ${path}`);
  }
  return snapshot;
}

function inspectGradleFile(root: string, path: string): InspectedGradleFile {
  const read = readPerformancePathText(root, path);
  if (!read.snapshot.exists || read.text === null) {
    throw new PerformanceGradleError('MISSING_GRADLE_FILE', `Missing Gradle source file: ${path}`);
  }
  const snapshot = read.snapshot;
  if (snapshot.kind !== 'file') {
    throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected a regular Gradle source file: ${path}`);
  }
  const lexed = lexGradle(read.text);
  if (hasLegacyApplyPlugin(lexed.tokens)) {
    throw new PerformanceGradleError('LEGACY_APPLY_PLUGIN', `Legacy apply-plugin syntax is unsupported: ${path}`);
  }
  const pluginBlocks = namedTopLevelBlocks(lexed, ['plugins']);
  const dependencyBlocks = namedTopLevelBlocks(lexed, ['dependencies']);
  if (pluginBlocks.length > 1 || dependencyBlocks.length > 1) {
    throw new PerformanceGradleError('AMBIGUOUS_STATIC_BLOCK', `Expected at most one top-level plugins/dependencies block: ${path}`);
  }
  const plugins = pluginBlocks.length === 1
    ? parseStaticPlugins(lexed.tokens.slice(pluginBlocks[0]!.openIndex + 1, pluginBlocks[0]!.closeIndex))
    : [];
  const dependencies = dependencyBlocks.length === 1
    ? parseStaticDependencies(lexed.tokens.slice(dependencyBlocks[0]!.openIndex + 1, dependencyBlocks[0]!.closeIndex))
    : [];
  return freezeGradleFile({
    snapshot,
    dsl: path.endsWith('.kts') ? 'kts' : 'groovy',
    source: read.text,
    blocks: freezeArray(lexed.blocks.map(publicBlock)),
    plugins: freezeArray(plugins),
    dependencies: freezeArray(dependencies)
  });
}

function parseStaticSettings(settings: InspectedGradleFile): SettingsLayout {
  const lexed = lexGradle(settings.source);
  const pluginManagement = lexed.blocks.filter((block) => block.name === 'pluginManagement' && block.depth === 0);
  if (pluginManagement.length !== 1) {
    throw new PerformanceGradleError('PLUGIN_MANAGEMENT_UNSUPPORTED', 'Expected one static pluginManagement block.');
  }
  const repositories = lexed.blocks.filter(
    (block) =>
      block.name === 'repositories' &&
      block.depth === pluginManagement[0]!.depth + 1 &&
      block.start > pluginManagement[0]!.bodyStart &&
      block.end < pluginManagement[0]!.end
  );
  if (repositories.length !== 1 || !hasStaticGoogleRepository(lexed.tokens, repositories[0])) {
    throw new PerformanceGradleError('PLUGIN_REPOSITORY_UNSUPPORTED', 'pluginManagement must contain one static repositories block with google().');
  }
  return {
    includedModules: freezeArray(parseStaticIncludes(lexed.tokens)),
    projectDirectories: parseStaticProjectDirectories(lexed.tokens)
  };
}

function resolveRootAgp(
  root: string,
  rootBuild: InspectedGradleFile,
  snapshots: PerformancePathSnapshot[]
): string | null {
  requireExactlyOneNamedBlock(rootBuild, 'plugins', 'root plugins');
  const androidDeclarations = rootBuild.plugins.filter(
    (declaration) => declaration.id === 'com.android.application' || declaration.alias === 'libs.plugins.android.application'
  );
  if (androidDeclarations.length !== 1) {
    throw new PerformanceGradleError('AGP_UNRESOLVABLE', 'Resolve AGP only through one direct root plugin declaration or the strict scaffold catalog alias.');
  }
  const declaration = androidDeclarations[0]!;
  if (declaration.id === 'com.android.application') {
    if (declaration.version === null || !declaration.applyFalse) {
      throw new PerformanceGradleError('AGP_UNRESOLVABLE', 'The direct root Android plugin must use a literal version and apply false.');
    }
    return declaration.version;
  }
  if (!declaration.applyFalse) {
    throw new PerformanceGradleError('AGP_UNRESOLVABLE', 'The catalog Android plugin alias must use apply false in the root build.');
  }
  const catalog = readPerformancePathText(root, join(root, CATALOG_PATH));
  snapshots.push(catalog.snapshot);
  if (catalog.text === null) {
    throw new PerformanceGradleError('AGP_UNRESOLVABLE', 'The Android plugin alias requires the strict scaffold version catalog.');
  }
  const version = parseStrictScaffoldCatalog(catalog.text);
  if (version === null) {
    throw new PerformanceGradleError('AGP_UNRESOLVABLE', 'The Android plugin alias does not match the strict scaffold catalog pattern.');
  }
  return version;
}

function chooseTargetModule(
  root: string,
  requestedTarget: string | undefined,
  settings: SettingsLayout,
  moduleDirectories: readonly { readonly projectPath: string; readonly directory: PerformancePathSnapshot }[],
  snapshots: PerformancePathSnapshot[]
): string {
  if (requestedTarget !== undefined) {
    const target = parseModulePath(requestedTarget);
    if (!settings.includedModules.includes(target)) {
      throw new PerformanceGradleError('TARGET_MODULE_UNSUPPORTED', `Configured target is not a static included module: ${target}`);
    }
    return target;
  }

  const candidates: string[] = [];
  for (const module of moduleDirectories) {
    if (!module.directory.exists || module.directory.kind !== 'directory') {
      continue;
    }
    let build: ExistingPerformancePathSnapshot;
    try {
      build = inspectExactlyOneDslFile(root, BUILD_FILES, snapshots, `candidate build for ${module.projectPath}`, module.directory.path);
    } catch (error: unknown) {
      if (error instanceof PerformanceGradleError && error.code === 'MISSING_GRADLE_FILE') {
        continue;
      }
      throw error;
    }
    const source = inspectGradleFile(root, build.path);
    if (hasAndroidApplicationPlugin(source.plugins)) {
      candidates.push(module.projectPath);
    }
  }
  if (candidates.length !== 1) {
    throw new PerformanceGradleError(
      'AMBIGUOUS_TARGET_MODULE',
      `Expected exactly one static non-root Android application module, found ${candidates.length}.`
    );
  }
  return candidates[0]!;
}

function compatibilityFor(gradleVersion: string | null, agpVersion: string | null): GradleLayoutCompatibility {
  if (gradleVersion === '9.1.0' && agpVersion === '9.0.1') {
    return Object.freeze({
      state: 'supported_layout' as const,
      gradleVersion: '9.1.0' as const,
      agpVersion: '9.0.1' as const,
      requiredJdk: 17 as const,
      runtimeJdk: 'not_inspected' as const,
      macrobenchmarkVersion: '1.5.0-alpha07' as const,
      baselineProfilePluginVersion: '1.5.0-alpha07' as const,
      profileInstallerVersion: '1.4.1' as const
    });
  }
  return Object.freeze({
    state: 'unsupported' as const,
    gradleVersion,
    agpVersion,
    reason: 'Automatic setup is available only for the fixture-proven Gradle 9.1.0 / AGP 9.0.1 / JDK 17 compatibility row.'
  });
}

function parseWrapperVersion(source: string): string | null {
  const values: string[] = [];
  for (const line of source.split(/\r?\n/)) {
    const index = line.indexOf('=');
    if (index === -1 || line.slice(0, index).trim() !== 'distributionUrl') {
      continue;
    }
    values.push(line.slice(index + 1).trim());
  }
  if (values.length !== 1) {
    return null;
  }
  const url = values[0]!.replaceAll('\\:', ':');
  const match = /(?:^|\/)gradle-([0-9]+(?:\.[0-9]+){2})-(?:bin|all)\.zip(?:$|[?#])/.exec(url);
  return match?.[1] ?? null;
}

function parseStrictScaffoldCatalog(source: string): string | null {
  let section = '';
  let agp: string | null = null;
  let androidPlugin: { id: string; versionRef: string } | null = null;
  let duplicate = false;

  for (const rawLine of source.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (line.length === 0) {
      continue;
    }
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).trim();
      continue;
    }
    const equals = line.indexOf('=');
    if (equals === -1) {
      continue;
    }
    const key = line.slice(0, equals).trim();
    const value = line.slice(equals + 1).trim();
    if (section === 'versions' && key === 'agp') {
      const parsed = parseTomlQuotedString(value);
      if (agp !== null || parsed === null) {
        duplicate = true;
      } else {
        agp = parsed;
      }
    }
    if (section === 'plugins' && key === 'android-application') {
      const parsed = parseTomlPluginInlineTable(value);
      if (androidPlugin !== null || parsed === null) {
        duplicate = true;
      } else {
        androidPlugin = parsed;
      }
    }
  }

  if (duplicate || agp === null || androidPlugin === null) {
    return null;
  }
  return androidPlugin.id === 'com.android.application' && androidPlugin.versionRef === 'agp' ? agp : null;
}

function parseTomlPluginInlineTable(value: string): { id: string; versionRef: string } | null {
  if (!value.startsWith('{') || !value.endsWith('}')) {
    return null;
  }
  const fields = splitTomlFields(value.slice(1, -1));
  const record = new Map<string, string>();
  for (const field of fields) {
    const equals = field.indexOf('=');
    if (equals === -1) {
      return null;
    }
    const key = field.slice(0, equals).trim();
    const parsed = parseTomlQuotedString(field.slice(equals + 1).trim());
    if ((key !== 'id' && key !== 'version.ref') || parsed === null || record.has(key)) {
      return null;
    }
    record.set(key, parsed);
  }
  const id = record.get('id');
  const versionRef = record.get('version.ref');
  return id !== undefined && versionRef !== undefined ? { id, versionRef } : null;
}

function splitTomlFields(value: string): string[] {
  const fields: string[] = [];
  let start = 0;
  let quote: string | null = null;
  let escaped = false;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!;
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ',') {
      fields.push(value.slice(start, index));
      start = index + 1;
    }
  }
  if (quote !== null) {
    return [];
  }
  fields.push(value.slice(start));
  return fields;
}

function parseTomlQuotedString(value: string): string | null {
  if (value.length < 2 || (value[0] !== '"' && value[0] !== "'") || value.at(-1) !== value[0]) {
    return null;
  }
  const content = value.slice(1, -1);
  return content.includes('\\') || content.includes('$') ? null : content;
}

function stripTomlComment(line: string): string {
  let quote: string | null = null;
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]!;
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '#') {
      return line.slice(0, index);
    }
  }
  return line;
}

function parseStaticIncludes(tokens: readonly GradleToken[]): string[] {
  const includes = new Set<string>();
  let index = 0;
  let depth = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token.value === '{') {
      depth += 1;
      index += 1;
      continue;
    }
    if (token.value === '}') {
      depth -= 1;
      index += 1;
      continue;
    }
    if (depth !== 0 || token.kind !== 'identifier' || token.value !== 'include') {
      index += 1;
      continue;
    }
    const parsed = parseIncludeArguments(tokens, index + 1);
    if (parsed === null) {
      throw new PerformanceGradleError('SETTINGS_INCLUDE_UNSUPPORTED', 'All included modules must use literal static include declarations.');
    }
    for (const module of parsed.modules) {
      const normalized = parseModulePath(module);
      if (includes.has(normalized)) {
        throw new PerformanceGradleError('SETTINGS_INCLUDE_UNSUPPORTED', `Duplicate static settings inclusion: ${normalized}`);
      }
      includes.add(normalized);
    }
    index = parsed.nextIndex;
  }
  return [...includes].sort(compareStrings);
}

function parseIncludeArguments(
  tokens: readonly GradleToken[],
  start: number
): { readonly modules: readonly string[]; readonly nextIndex: number } | null {
  const first = tokens[start];
  if (first?.value === '(') {
    const close = matchingParen(tokens, start);
    if (close === null) {
      return null;
    }
    const values = parseCommaSeparatedStringTokens(tokens.slice(start + 1, close));
    return values === null ? null : { modules: values, nextIndex: close + 1 };
  }
  const values: string[] = [];
  let index = start;
  let expectValue = true;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token.kind === 'newline' || token.value === ';') {
      break;
    }
    if (expectValue) {
      if (token.kind !== 'string' || token.interpolated) {
        return null;
      }
      values.push(token.value);
      expectValue = false;
    } else if (token.value === ',') {
      expectValue = true;
    } else {
      return null;
    }
    index += 1;
  }
  return values.length > 0 && !expectValue ? { modules: values, nextIndex: index } : null;
}

function parseStaticProjectDirectories(tokens: readonly GradleToken[]): ReadonlyMap<string, string> {
  const mappings = new Map<string, string>();
  let index = 0;
  let depth = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token.value === '{') {
      depth += 1;
      index += 1;
      continue;
    }
    if (token.value === '}') {
      depth -= 1;
      index += 1;
      continue;
    }
    if (depth !== 0 || token.kind !== 'identifier' || token.value !== 'project') {
      index += 1;
      continue;
    }
    const parsed = parseProjectDirectoryAssignment(tokens, index);
    if (parsed === null) {
      if (looksLikeProjectDirectoryAssignment(tokens, index)) {
        throw new PerformanceGradleError(
          'SETTINGS_PROJECT_DIR_UNSUPPORTED',
          'projectDir mappings must use project(":module") and file("literal/path").'
        );
      }
      index += 1;
      continue;
    }
    const module = parseModulePath(parsed.module);
    if (mappings.has(module)) {
      throw new PerformanceGradleError('SETTINGS_PROJECT_DIR_UNSUPPORTED', `Duplicate projectDir mapping: ${module}`);
    }
    mappings.set(module, parsed.path);
    index = parsed.nextIndex;
  }
  return mappings;
}

function looksLikeProjectDirectoryAssignment(tokens: readonly GradleToken[], index: number): boolean {
  if (tokens[index + 1]?.value !== '(') {
    return false;
  }
  const close = matchingParen(tokens, index + 1);
  if (close === null) {
    return true;
  }
  return (
    tokens[close + 1]?.value === '.' &&
    tokens[close + 2]?.kind === 'identifier' &&
    tokens[close + 2]?.value === 'projectDir' &&
    tokens[close + 3]?.value === '='
  );
}

function parseProjectDirectoryAssignment(
  tokens: readonly GradleToken[],
  index: number
): { readonly module: string; readonly path: string; readonly nextIndex: number } | null {
  if (tokens[index + 1]?.value !== '(' || tokens[index + 2]?.kind !== 'string' || tokens[index + 2]?.interpolated || tokens[index + 3]?.value !== ')') {
    return null;
  }
  let cursor = index + 4;
  if (tokens[cursor]?.value !== '.' || tokens[cursor + 1]?.kind !== 'identifier' || tokens[cursor + 1]?.value !== 'projectDir') {
    return null;
  }
  cursor += 2;
  if (tokens[cursor]?.value !== '=') {
    return null;
  }
  cursor += 1;
  if (
    tokens[cursor]?.kind !== 'identifier' ||
    tokens[cursor]?.value !== 'file' ||
    tokens[cursor + 1]?.value !== '(' ||
    tokens[cursor + 2]?.kind !== 'string' ||
    tokens[cursor + 2]?.interpolated ||
    tokens[cursor + 3]?.value !== ')'
  ) {
    throw new PerformanceGradleError('SETTINGS_PROJECT_DIR_UNSUPPORTED', 'projectDir must use file("literal/path").');
  }
  return {
    module: tokens[index + 2]!.value,
    path: tokens[cursor + 2]!.value,
    nextIndex: cursor + 4
  };
}

function resolveModuleDirectory(root: string, projectPath: string, mappings: ReadonlyMap<string, string>): string {
  const mapped = mappings.get(projectPath);
  const candidate = mapped === undefined
    ? join(root, ...projectPath.slice(1).split(':'))
    : resolve(root, mapped);
  if (!isInside(root, candidate)) {
    throw new PerformanceGradleError('PATH_OUTSIDE_PROJECT_ROOT', `Module ${projectPath} resolves outside the project root.`);
  }
  return candidate;
}

function parseModulePath(value: string): string {
  if (!value.startsWith(':') || value.includes('/') || value.includes('\\')) {
    throw new PerformanceGradleError('TARGET_MODULE_UNSUPPORTED', `Expected a colon-delimited Gradle module path, received ${JSON.stringify(value)}.`);
  }
  const segments = value.slice(1).split(':');
  if (
    segments.length === 0 ||
    segments.some((segment) => segment.length === 0 || segment === '.' || segment === '..' || !/^[A-Za-z0-9_.-]+$/.test(segment))
  ) {
    throw new PerformanceGradleError('TARGET_MODULE_UNSUPPORTED', `Invalid Gradle module path: ${JSON.stringify(value)}.`);
  }
  return `:${segments.join(':')}`;
}

function hasStaticGoogleRepository(tokens: readonly GradleToken[], block: InternalGradleBlock | undefined): boolean {
  if (block === undefined) {
    return false;
  }
  const statements = splitStatements(tokens.slice(block.openIndex + 1, block.closeIndex));
  let hasGoogle = false;
  for (const statement of statements) {
    if (statement.length !== 3 || statement[0]?.kind !== 'identifier' || statement[1]?.value !== '(' || statement[2]?.value !== ')') {
      return false;
    }
    if (statement[0]!.value === 'google') {
      hasGoogle = true;
    }
  }
  return hasGoogle;
}

function requireExactlyOneNamedBlock(file: InspectedGradleFile, name: string, label: string): void {
  const count = file.blocks.filter((block) => block.name === name && isTopLevelBlock(file.source, block)).length;
  if (count !== 1) {
    throw new PerformanceGradleError('AMBIGUOUS_STATIC_BLOCK', `Expected exactly one static ${label} block.`);
  }
}

function isTopLevelBlock(source: string, block: StaticGradleBlock): boolean {
  const lexed = lexGradle(source);
  return lexed.blocks.some((candidate) => candidate.start === block.start && candidate.depth === 0);
}

function hasAndroidApplicationPlugin(plugins: readonly GradlePluginDeclaration[]): boolean {
  return plugins.some(
    (plugin) => plugin.id === 'com.android.application' || plugin.alias === 'libs.plugins.android.application'
  );
}

function parseStaticPlugins(tokens: readonly GradleToken[]): GradlePluginDeclaration[] {
  const declarations: GradlePluginDeclaration[] = [];
  for (const statement of splitStatements(tokens)) {
    if (statement.length === 0) {
      continue;
    }
    const declaration = parsePluginDeclaration(statement);
    if (declaration === null) {
      throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'plugins block must contain only static literal id(...) or alias(libs.plugins...) declarations.');
    }
    declarations.push(Object.freeze(declaration));
  }
  return declarations;
}

function parsePluginDeclaration(tokens: readonly GradleToken[]): GradlePluginDeclaration | null {
  const first = tokens[0];
  if (first?.kind !== 'identifier') {
    return null;
  }
  let index = 1;
  let id: string | null = null;
  let alias: string | null = null;
  if (first.value === 'id') {
    const parsed = parsePluginIdArgument(tokens, index);
    if (parsed === null) {
      return null;
    }
    id = parsed.value;
    index = parsed.nextIndex;
  } else if (first.value === 'alias') {
    const parsed = parsePluginAliasArgument(tokens, index);
    if (parsed === null) {
      return null;
    }
    alias = parsed.value;
    index = parsed.nextIndex;
  } else {
    return null;
  }

  let version: string | null = null;
  if (tokens[index]?.kind === 'identifier' && tokens[index]?.value === 'version') {
    const candidate = tokens[index + 1];
    if (candidate?.kind !== 'string' || candidate.interpolated) {
      return null;
    }
    version = candidate.value;
    index += 2;
  }

  let applyFalse = false;
  if (tokens[index]?.kind === 'identifier' && tokens[index]?.value === 'apply') {
    if (tokens[index + 1]?.kind !== 'identifier' || tokens[index + 1]?.value !== 'false') {
      return null;
    }
    applyFalse = true;
    index += 2;
  }
  return index === tokens.length ? { id, alias, version, applyFalse } : null;
}

function parsePluginIdArgument(tokens: readonly GradleToken[], start: number): { readonly value: string; readonly nextIndex: number } | null {
  if (tokens[start]?.value === '(') {
    if (tokens[start + 1]?.kind !== 'string' || tokens[start + 1]?.interpolated || tokens[start + 2]?.value !== ')') {
      return null;
    }
    return { value: tokens[start + 1]!.value, nextIndex: start + 3 };
  }
  if (tokens[start]?.kind === 'string' && !tokens[start]?.interpolated) {
    return { value: tokens[start]!.value, nextIndex: start + 1 };
  }
  return null;
}

function parsePluginAliasArgument(tokens: readonly GradleToken[], start: number): { readonly value: string; readonly nextIndex: number } | null {
  if (tokens[start]?.value !== '(') {
    return null;
  }
  const close = matchingParen(tokens, start);
  if (close === null) {
    return null;
  }
  const path = parseDottedIdentifier(tokens.slice(start + 1, close));
  return path !== null && path.startsWith('libs.plugins.') ? { value: path, nextIndex: close + 1 } : null;
}

function parseStaticDependencies(tokens: readonly GradleToken[]): GradleDependencyDeclaration[] {
  const dependencies: GradleDependencyDeclaration[] = [];
  for (const statement of splitStatements(tokens)) {
    if (statement.length === 0) {
      continue;
    }
    const parsed = parseDependencyDeclaration(statement);
    if (parsed === null) {
      throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'dependencies block must contain only static literal dependency declarations.');
    }
    dependencies.push(Object.freeze(parsed));
  }
  return dependencies;
}

function parseDependencyDeclaration(tokens: readonly GradleToken[]): GradleDependencyDeclaration | null {
  const configuration = tokens[0];
  if (configuration?.kind !== 'identifier') {
    return null;
  }
  const expressionTokens = tokens.slice(1);
  let expressions: readonly StaticExpression[] | null;
  if (expressionTokens[0]?.value === '(') {
    const close = matchingParen(expressionTokens, 0);
    if (close === null || close !== expressionTokens.length - 1) {
      return null;
    }
    expressions = parseStaticExpressionList(expressionTokens.slice(1, close));
  } else {
    expressions = parseStaticExpressionList(expressionTokens);
  }
  if (expressions === null || expressions.length !== 1) {
    return null;
  }
  const expression = expressions[0]!;
  if (configuration.value === 'baselineProfile') {
    if (expression.kind !== 'call' || expression.name !== 'project' || expression.args.length !== 1 || expression.args[0]?.kind !== 'string') {
      return null;
    }
    return { configuration: configuration.value, projectPath: expression.args[0]!.value };
  }
  return { configuration: configuration.value, projectPath: null };
}

type StaticExpression =
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'alias'; readonly value: string }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly StaticExpression[] };

function parseStaticExpressionList(tokens: readonly GradleToken[]): readonly StaticExpression[] | null {
  const expressions: StaticExpression[] = [];
  let index = 0;
  while (index < tokens.length) {
    const parsed = parseStaticExpression(tokens, index);
    if (parsed === null) {
      return null;
    }
    expressions.push(parsed.expression);
    index = parsed.nextIndex;
    if (index === tokens.length) {
      break;
    }
    if (tokens[index]?.value !== ',') {
      return null;
    }
    index += 1;
  }
  return expressions;
}

function parseStaticExpression(
  tokens: readonly GradleToken[],
  start: number
): { readonly expression: StaticExpression; readonly nextIndex: number } | null {
  const token = tokens[start];
  if (token?.kind === 'string' && !token.interpolated) {
    return { expression: { kind: 'string', value: token.value }, nextIndex: start + 1 };
  }
  if (token?.kind !== 'identifier') {
    return null;
  }
  if (tokens[start + 1]?.value === '(') {
    const close = matchingParen(tokens, start + 1);
    if (close === null) {
      return null;
    }
    const args = parseStaticExpressionList(tokens.slice(start + 2, close));
    if (args === null) {
      return null;
    }
    return { expression: { kind: 'call', name: token.value, args }, nextIndex: close + 1 };
  }
  const dotted = parseDottedIdentifierAt(tokens, start);
  if (dotted === null || !dotted.value.startsWith('libs.')) {
    return null;
  }
  return { expression: { kind: 'alias', value: dotted.value }, nextIndex: dotted.nextIndex };
}

function parseDottedIdentifier(tokens: readonly GradleToken[]): string | null {
  const parsed = parseDottedIdentifierAt(tokens, 0);
  return parsed !== null && parsed.nextIndex === tokens.length ? parsed.value : null;
}

function parseDottedIdentifierAt(
  tokens: readonly GradleToken[],
  start: number
): { readonly value: string; readonly nextIndex: number } | null {
  const first = tokens[start];
  if (first?.kind !== 'identifier') {
    return null;
  }
  const parts = [first.value];
  let index = start + 1;
  while (tokens[index]?.value === '.') {
    const segment = tokens[index + 1];
    if (segment?.kind !== 'identifier') {
      return null;
    }
    parts.push(segment.value);
    index += 2;
  }
  return { value: parts.join('.'), nextIndex: index };
}

function splitStatements(tokens: readonly GradleToken[]): readonly (readonly GradleToken[])[] {
  const statements: GradleToken[][] = [];
  let current: GradleToken[] = [];
  let parens = 0;
  for (const token of tokens) {
    if ((token.kind === 'newline' || token.value === ';') && parens === 0) {
      if (current.length > 0) {
        statements.push(current);
        current = [];
      }
      continue;
    }
    if (token.value === '(') {
      parens += 1;
    } else if (token.value === ')') {
      parens -= 1;
      if (parens < 0) {
        throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'Unexpected closing parenthesis in static Gradle block.');
      }
    }
    if (token.value === '{' || token.value === '}') {
      throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'Nested closures are not static Gradle block declarations.');
    }
    current.push(token);
  }
  if (parens !== 0) {
    throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'Unbalanced parentheses in static Gradle block.');
  }
  if (current.length > 0) {
    statements.push(current);
  }
  return statements;
}

function lexGradle(source: string): LexedGradleSource {
  const tokens: GradleToken[] = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index]!;
    if (character === '\r' || character === '\n') {
      const end = character === '\r' && source[index + 1] === '\n' ? index + 2 : index + 1;
      tokens.push({ kind: 'newline', value: '\n', start: index, end, interpolated: false });
      index = end;
      continue;
    }
    if (/\s/.test(character)) {
      index += 1;
      continue;
    }
    if (character === '/' && source[index + 1] === '/') {
      index += 2;
      while (index < source.length && source[index] !== '\r' && source[index] !== '\n') {
        index += 1;
      }
      continue;
    }
    if (character === '/' && source[index + 1] === '*') {
      index += 2;
      let closed = false;
      while (index < source.length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          index += 2;
          closed = true;
          break;
        }
        if (source[index] === '\r' || source[index] === '\n') {
          const end = source[index] === '\r' && source[index + 1] === '\n' ? index + 2 : index + 1;
          tokens.push({ kind: 'newline', value: '\n', start: index, end, interpolated: false });
          index = end;
        } else {
          index += 1;
        }
      }
      if (!closed) {
        throw new PerformanceGradleError('GRADLE_SOURCE_INVALID', 'Unterminated Gradle block comment.');
      }
      continue;
    }
    if (character === '"' || character === "'") {
      const string = lexString(source, index, character);
      tokens.push(string.token);
      index = string.nextIndex;
      continue;
    }
    if (/[A-Za-z_$]/.test(character)) {
      const start = index;
      index += 1;
      while (index < source.length && /[A-Za-z0-9_$-]/.test(source[index]!)) {
        index += 1;
      }
      tokens.push({ kind: 'identifier', value: source.slice(start, index), start, end: index, interpolated: false });
      continue;
    }
    if ('{}().,;=:+[]'.includes(character)) {
      tokens.push({ kind: 'symbol', value: character, start: index, end: index + 1, interpolated: false });
      index += 1;
      continue;
    }
    tokens.push({ kind: 'symbol', value: character, start: index, end: index + 1, interpolated: false });
    index += 1;
  }

  return { tokens, blocks: locateBlocks(tokens) };
}

function lexString(source: string, start: number, quote: '"' | "'"): { readonly token: GradleToken; readonly nextIndex: number } {
  const triple = source.slice(start, start + 3) === quote.repeat(3);
  const openingLength = triple ? 3 : 1;
  let index = start + openingLength;
  let escaped = false;
  let interpolated = false;
  while (index < source.length) {
    if (triple && source.slice(index, index + 3) === quote.repeat(3)) {
      return {
        token: {
          kind: 'string',
          value: source.slice(start + openingLength, index),
          start,
          end: index + 3,
          interpolated: true
        },
        nextIndex: index + 3
      };
    }
    const character = source[index]!;
    if (!triple && character === quote && !escaped) {
      return {
        token: {
          kind: 'string',
          value: source.slice(start + openingLength, index),
          start,
          end: index + 1,
          interpolated
        },
        nextIndex: index + 1
      };
    }
    if (!triple && character === '\\' && !escaped) {
      escaped = true;
      index += 1;
      continue;
    }
    if (quote === '"' && character === '$' && !escaped) {
      interpolated = true;
    }
    escaped = false;
    index += 1;
  }
  throw new PerformanceGradleError('GRADLE_SOURCE_INVALID', 'Unterminated Gradle string literal.');
}

function locateBlocks(tokens: readonly GradleToken[]): readonly InternalGradleBlock[] {
  const blocks: InternalGradleBlock[] = [];
  const stack: { readonly openIndex: number; readonly block: Omit<InternalGradleBlock, 'closeIndex' | 'bodyEnd' | 'end'> | null }[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.value === '{') {
      const nameToken = tokens[index - 1];
      const previous = tokens[index - 2];
      const canBeBlock =
        nameToken?.kind === 'identifier' &&
        previous?.value !== '.' &&
        (previous === undefined || previous.kind === 'newline' || previous.value === '{' || previous.value === '}' || previous.value === ';');
      const depth = stack.length;
      const block = canBeBlock
        ? {
            name: nameToken!.value,
            start: nameToken!.start,
            bodyStart: token.end,
            depth,
            nameIndex: index - 1,
            openIndex: index
          }
        : null;
      stack.push({ openIndex: index, block });
      continue;
    }
    if (token.value === '}') {
      const opening = stack.pop();
      if (opening === undefined) {
        throw new PerformanceGradleError('GRADLE_SOURCE_INVALID', 'Unexpected closing Gradle brace.');
      }
      if (opening.block !== null) {
        blocks.push({ ...opening.block, bodyEnd: token.start, end: token.end, closeIndex: index });
      }
    }
  }
  if (stack.length > 0) {
    throw new PerformanceGradleError('GRADLE_SOURCE_INVALID', 'Unbalanced Gradle braces.');
  }
  return blocks.sort((left, right) => left.start - right.start);
}

function namedTopLevelBlocks(lexed: LexedGradleSource, names: readonly string[]): readonly InternalGradleBlock[] {
  return lexed.blocks.filter((block) => block.depth === 0 && names.includes(block.name));
}

function hasLegacyApplyPlugin(tokens: readonly GradleToken[]): boolean {
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index]?.kind !== 'identifier' || tokens[index]?.value !== 'apply') {
      continue;
    }
    const first = tokens[index + 1];
    const second = tokens[index + 2];
    if (first?.kind === 'identifier' && first.value === 'plugin' && second?.value === ':') {
      return true;
    }
    if (first?.value === '(' && second?.kind === 'identifier' && second.value === 'plugin') {
      return true;
    }
  }
  return false;
}

function matchingParen(tokens: readonly GradleToken[], openIndex: number): number | null {
  if (tokens[openIndex]?.value !== '(') {
    return null;
  }
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    if (tokens[index]?.value === '(') {
      depth += 1;
    } else if (tokens[index]?.value === ')') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return null;
}

function parseCommaSeparatedStringTokens(tokens: readonly GradleToken[]): readonly string[] | null {
  const values: string[] = [];
  let expectString = true;
  for (const token of tokens) {
    if (expectString) {
      if (token.kind !== 'string' || token.interpolated) {
        return null;
      }
      values.push(token.value);
      expectString = false;
    } else if (token.value === ',') {
      expectString = true;
    } else {
      return null;
    }
  }
  return values.length > 0 && !expectString ? values : null;
}

function assertContainedPath(root: string, candidate: string): string {
  const path = resolve(candidate);
  if (!isInsideOrSame(root, path)) {
    throw new PerformanceGradleError('PATH_OUTSIDE_PROJECT_ROOT', `Path escapes the project root: ${candidate}`);
  }
  return path;
}

function inspectPathWithoutFollowingLinks(root: string, path: string): BigIntStats | null {
  let rootStats: BigIntStats;
  try {
    rootStats = lstatSync(root, { bigint: true });
  } catch (error: unknown) {
    throw new PerformanceGradleError('INVALID_PROJECT_ROOT', `Unable to inspect project root ${root}: ${errorMessage(error)}`);
  }
  if (rootStats.isSymbolicLink()) {
    throw new PerformanceGradleError('SYMLINK_REJECTED', `Refusing project-root symlink: ${root}`);
  }
  if (!rootStats.isDirectory()) {
    throw new PerformanceGradleError('INVALID_PROJECT_ROOT', `Expected project root directory: ${root}`);
  }
  if (path === root) {
    return rootStats;
  }
  const relativePath = relative(root, path);
  const parts = relativePath.split(sep).filter(Boolean);
  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    current = join(current, parts[index]!);
    let stats: BigIntStats;
    try {
      stats = lstatSync(current, { bigint: true });
    } catch (error: unknown) {
      if (nodeErrorCode(error) === 'ENOENT') {
        return null;
      }
      throw new PerformanceGradleError('PROJECT_READ_FAILED', `Unable to inspect ${current}: ${errorMessage(error)}`);
    }
    if (stats.isSymbolicLink()) {
      throw new PerformanceGradleError('SYMLINK_REJECTED', `Refusing symlinked project path: ${current}`);
    }
    if (index < parts.length - 1 && !stats.isDirectory()) {
      throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected directory path component: ${current}`);
    }
    if (index === parts.length - 1) {
      return stats;
    }
  }
  return null;
}

function readExistingRegularFile(path: string, initial: BigIntStats): { readonly buffer: Buffer; readonly stats: BigIntStats } {
  if (initial.size > BigInt(MAX_TEXT_FILE_BYTES)) {
    throw new PerformanceGradleError('FILE_TOO_LARGE', `Refusing source larger than ${MAX_TEXT_FILE_BYTES} bytes: ${path}`);
  }
  let descriptor: number | undefined;
  try {
    let flags = constants.O_RDONLY;
    if (typeof constants.O_NONBLOCK === 'number') {
      flags |= constants.O_NONBLOCK;
    }
    if (typeof constants.O_NOFOLLOW === 'number') {
      flags |= constants.O_NOFOLLOW;
    }
    descriptor = openSync(path, flags);
    const descriptorStats = fstatSync(descriptor, { bigint: true });
    if (!descriptorStats.isFile()) {
      throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected a regular file descriptor: ${path}`);
    }
    if (descriptorStats.dev !== initial.dev || descriptorStats.ino !== initial.ino) {
      throw new PerformanceGradleError('STALE_PATH', `File identity changed while opening: ${path}`);
    }
    if (descriptorStats.size > BigInt(MAX_TEXT_FILE_BYTES)) {
      throw new PerformanceGradleError('FILE_TOO_LARGE', `Refusing source larger than ${MAX_TEXT_FILE_BYTES} bytes: ${path}`);
    }
    const buffer = readFileSync(descriptor);
    const finalStats = fstatSync(descriptor, { bigint: true });
    if (finalStats.dev !== descriptorStats.dev || finalStats.ino !== descriptorStats.ino || finalStats.size !== descriptorStats.size) {
      throw new PerformanceGradleError('STALE_PATH', `File changed during inspection: ${path}`);
    }
    return { buffer, stats: finalStats };
  } catch (error: unknown) {
    if (error instanceof PerformanceGradleError) {
      throw error;
    }
    throw new PerformanceGradleError('PROJECT_READ_FAILED', `Unable to read ${path}: ${errorMessage(error)}`);
  } finally {
    if (descriptor !== undefined) {
      closeSync(descriptor);
    }
  }
}

function snapshotFromStats(
  path: string,
  stats: BigIntStats,
  kind: PerformancePathKind,
  hash: string | null
): ExistingPerformancePathSnapshot {
  if (stats.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new PerformanceGradleError('FILE_TOO_LARGE', `Path size exceeds JSON-safe range: ${path}`);
  }
  return {
    path,
    exists: true,
    kind,
    dev: stats.dev.toString(),
    ino: stats.ino.toString(),
    mode: Number(stats.mode),
    size: Number(stats.size),
    sha256: hash
  };
}

function publicBlock(block: InternalGradleBlock): StaticGradleBlock {
  return Object.freeze({
    name: block.name,
    start: block.start,
    bodyStart: block.bodyStart,
    bodyEnd: block.bodyEnd,
    end: block.end
  });
}

function freezeSnapshot(snapshot: PerformancePathSnapshot): PerformancePathSnapshot {
  return Object.freeze({ ...snapshot });
}

function freezeGradleFile(file: InspectedGradleFile): InspectedGradleFile {
  return Object.freeze({
    ...file,
    blocks: freezeArray(file.blocks),
    plugins: freezeArray(file.plugins),
    dependencies: freezeArray(file.dependencies)
  });
}

function freezeAccepted(value: AcceptedPerformanceGradleInspection): AcceptedPerformanceGradleInspection {
  return Object.freeze({
    ...value,
    includedModules: freezeArray(value.includedModules),
    moduleDirectories: freezeArray(value.moduleDirectories),
    snapshots: freezeArray(value.snapshots)
  });
}

function freezeRejected(value: RejectedPerformanceGradleInspection): RejectedPerformanceGradleInspection {
  return Object.freeze({ ...value, snapshots: freezeArray(value.snapshots) });
}

function freezeArray<T>(values: readonly T[]): readonly T[] {
  return Object.freeze([...values]);
}

function uniqueSnapshots(snapshots: readonly PerformancePathSnapshot[]): readonly PerformancePathSnapshot[] {
  const byPath = new Map<string, PerformancePathSnapshot>();
  for (const snapshot of snapshots) {
    byPath.set(snapshot.path, snapshot);
  }
  return freezeArray([...byPath.values()].sort((left, right) => compareStrings(left.path, right.path)));
}

function sha256(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function isInside(root: string, candidate: string): boolean {
  return isInsideOrSame(root, candidate) && candidate !== root;
}

function isInsideOrSame(root: string, candidate: string): boolean {
  const relativePath = relative(root, candidate);
  return relativePath === '' || (!relativePath.startsWith(`..${sep}`) && relativePath !== '..' && !isAbsolute(relativePath));
}

function nodeErrorCode(error: unknown): string | null {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeInspectionError(error: unknown, root: string): PerformanceGradleError {
  if (error instanceof PerformanceGradleError) {
    return error;
  }
  return new PerformanceGradleError('PROJECT_INSPECTION_FAILED', `Unable to inspect ${basename(root)}: ${errorMessage(error)}`);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
