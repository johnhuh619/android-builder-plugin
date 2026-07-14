import { spawnSync } from 'node:child_process';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const PERFORMANCE_BENCHMARK_MODULE = ':performance-benchmark' as const;
export const PERFORMANCE_SETUP_MARKER = 'androidbuildmcp:performance-setup:v1' as const;

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'] as const;
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'] as const;
const WRAPPER_PROPERTIES = join('gradle', 'wrapper', 'gradle-wrapper.properties');
const CATALOG_PATH = join('gradle', 'libs.versions.toml');
const PERFORMANCE_CONFIG_PATH = join('.android-performance', 'config.json');
const MAX_TEXT_FILE_BYTES = 4 * 1024 * 1024;
// Worst case: fixed project reads plus one directory, two DSL candidates, and one source read per module.
const MAX_INCLUDED_MODULES = 32;
const BASE_INSPECTION_PATH_OPERATIONS = 15;
const MAX_PATH_OPERATIONS_PER_INCLUDED_MODULE = 4;
const MAX_INSPECTION_PATH_OPERATIONS = BASE_INSPECTION_PATH_OPERATIONS +
  MAX_PATH_OPERATIONS_PER_INCLUDED_MODULE * MAX_INCLUDED_MODULES;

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

/**
 * A root catalog alias resolved only from its static `[plugins]` table. A null
 * id means the alias could not be resolved safely and must not be used to
 * infer plugin ownership.
 */
export interface ResolvedGradlePluginAlias {
  readonly alias: string;
  readonly pluginId: string | null;
}

export interface GradleDependencyDeclaration {
  readonly configuration: string;
  readonly projectPath: string | null;
}

export interface InspectedGradleFile {
  readonly snapshot: ExistingPerformancePathSnapshot;
  readonly dsl: GradleDsl;
  readonly plugins: readonly GradlePluginDeclaration[];
  readonly dependencies: readonly GradleDependencyDeclaration[];
}

/**
 * Raw source and block offsets are deliberately internal: inspection results are
 * serialized by MCP callers and must never disclose Gradle source text.
 */
interface ParsedGradleFile extends InspectedGradleFile {
  readonly source: string;
  readonly blocks: readonly StaticGradleBlock[];
}

export interface PerformanceBenchmarkBuildInspection extends InspectedGradleFile {
  readonly targetProjectPath: string | null;
  readonly hasOwnershipMarker: boolean;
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
  readonly rootPluginAliases: readonly ResolvedGradlePluginAlias[];
  readonly ownershipMarkers: {
    readonly settings: boolean;
    readonly rootBuild: boolean;
    readonly targetBuild: boolean;
  };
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
  readonly quote?: '"' | "'";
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
  const read = securelyReadPerformancePath(root, path, false);
  if (!read.exists) {
    return freezeSnapshot({ path, exists: false });
  }
  return freezeSnapshot(snapshotFromSecureRead(path, read));
}

export function readPerformancePathText(projectRoot: string, candidate: string): ReadPerformancePathTextResult {
  const root = resolve(projectRoot);
  const path = assertContainedPath(root, candidate);
  const read = securelyReadPerformancePath(root, path, true);
  if (!read.exists) {
    return Object.freeze({ snapshot: freezeSnapshot({ path, exists: false }), text: null });
  }
  if (read.kind !== 'file' || read.buffer === null) {
    throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected a regular file: ${path}`);
  }
  const snapshot = freezeSnapshot(snapshotFromSecureRead(path, read));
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

export function scanStaticGradleBlocks(source: string, dsl: GradleDsl = 'kts'): StaticGradleBlockScan {
  try {
    const lexed = lexGradle(source, dsl);
    const blocks = namedTopLevelBlocks(lexed, ['plugins', 'dependencies']);
    for (const name of ['plugins', 'dependencies'] as const) {
      const matching = blocks.filter((block) => block.name === name);
      if (matching.length > 1) {
        return { ok: false, reason: `Expected exactly one ${name} block, found ${matching.length}.` };
      }
      if (matching.length === 1) {
        if (name === 'plugins') {
          parseStaticPlugins(lexed.tokens.slice(matching[0]!.openIndex + 1, matching[0]!.closeIndex), dsl);
        } else {
          parseStaticDependencies(lexed.tokens.slice(matching[0]!.openIndex + 1, matching[0]!.closeIndex), dsl);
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
    const settingsFile = inspectGradleFile(root, settings.path);
    const settingsLayout = parseStaticSettings(settingsFile);
    requireInspectionPathBudget(settingsLayout.includedModules.length);

    const rootBuild = inspectExactlyOneDslFile(root, BUILD_FILES, snapshots, 'root build');
    const wrapper = requireRegularFile(root, join(root, WRAPPER_PROPERTIES), snapshots, 'MISSING_GRADLE_WRAPPER');
    const wrapperText = readPerformancePathText(root, wrapper.path);
    if (wrapperText.text === null) {
      throw new PerformanceGradleError('MISSING_GRADLE_WRAPPER', `Missing Gradle wrapper properties: ${wrapper.path}`);
    }
    snapshots.push(wrapperText.snapshot);
    const gradleVersion = parseWrapperVersion(wrapperText.text);

    const rootBuildFile = inspectGradleFile(root, rootBuild.path);
    const rootPluginCatalog = readRootPluginCatalog(root, rootBuildFile, snapshots);
    const rootPluginAliases = resolveRootPluginAliases(rootBuildFile.plugins, rootPluginCatalog);
    const rootAgp = resolveRootAgp(rootBuildFile, rootPluginCatalog);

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
      settings: publicGradleFile(settingsFile),
      rootBuild: publicGradleFile(rootBuildFile),
      rootPluginAliases: freezeArray(rootPluginAliases),
      ownershipMarkers: Object.freeze({
        settings: hasPerformanceOwnershipMarker(settingsFile.source),
        rootBuild: hasPerformanceOwnershipMarker(rootBuildFile.source),
        targetBuild: hasPerformanceOwnershipMarker(targetBuildFile.source)
      }),
      wrapper,
      target: Object.freeze({
        projectPath: targetPath,
        directory: targetDirectory,
        build: publicGradleFile(targetBuildFile),
        dsl: targetBuildFile.dsl
      }),
      includedModules: freezeArray([...settingsLayout.includedModules]),
      moduleDirectories: freezeArray(moduleDirectories),
      compatibility,
      snapshots: uniqueSnapshots(snapshots)
    });
  } catch (error: unknown) {
    const failure = normalizeInspectionError(error);
    return freezeRejected({
      state: 'rejected',
      code: failure.code,
      message: failure.message,
      snapshots: uniqueSnapshots(snapshots)
    });
  }
}

export function inspectPerformanceBenchmarkBuild(
  projectRoot: string,
  directory: string
): PerformanceBenchmarkBuildInspection | null {
  const root = resolve(projectRoot);
  const candidates = BUILD_FILES.map((name) => snapshotPerformancePath(root, join(directory, name)));
  for (const candidate of candidates) {
    if (candidate.exists && candidate.kind !== 'file') {
      throw new PerformanceGradleError('UNSAFE_PATH_KIND', 'Expected a regular benchmark build file.');
    }
  }
  const existing = candidates.filter(
    (candidate): candidate is ExistingPerformancePathSnapshot => candidate.exists && candidate.kind === 'file'
  );
  if (existing.length !== 1) {
    return null;
  }
  const parsed = inspectGradleFile(root, existing[0]!.path);
  return freezeBenchmarkBuild({
    ...publicGradleFile(parsed),
    targetProjectPath: literalGradleProperty(parsed, 'android', 'targetProjectPath'),
    hasOwnershipMarker: hasPerformanceOwnershipMarker(parsed.source)
  });
}

function literalGradleProperty(
  file: ParsedGradleFile,
  blockName: string,
  propertyName: string
): string | null {
  const lexed = lexGradle(file.source, file.dsl);
  const matching = lexed.blocks.filter((block) => block.name === blockName && block.depth === 0);
  if (matching.length !== 1) {
    return null;
  }
  if (!hasOnlyStaticBenchmarkTopLevelBlocks(lexed)) {
    return null;
  }
  const body = lexed.tokens.slice(matching[0]!.openIndex + 1, matching[0]!.closeIndex);
  if (blockName === 'android' && propertyName === 'targetProjectPath') {
    return parseCanonicalBenchmarkAndroidTargetProjectPath(body, file.dsl);
  }
  return parseCanonicalLiteralGradleProperty(body, propertyName);
}

/**
 * The generated AGP 9 benchmark module needs a namespace and the fixture's
 * 36.1 compile SDK declaration as well as targetProjectPath. Keep recognition
 * closed: only those three static android entries are accepted.
 */
function parseCanonicalBenchmarkAndroidTargetProjectPath(
  tokens: readonly GradleToken[],
  dsl: GradleDsl
): string | null {
  let index = 0;
  let namespaceSeen = false;
  let compileSdkSeen = false;
  let targetProjectPath: string | null = null;
  while (index < tokens.length) {
    while (tokens[index]?.kind === 'newline' || tokens[index]?.value === ';') {
      index += 1;
    }
    if (index >= tokens.length) {
      break;
    }
    const name = tokens[index];
    if (name?.kind !== 'identifier') {
      return null;
    }
    if (name.value === 'compileSdk') {
      if (compileSdkSeen || tokens[index + 1]?.kind !== 'symbol' || tokens[index + 1]?.value !== '{') {
        return null;
      }
      const close = matchingBrace(tokens, index + 1);
      if (close === null || !isCanonicalFixtureCompileSdk(tokens.slice(index + 2, close))) {
        return null;
      }
      compileSdkSeen = true;
      const next = nextCanonicalAndroidStatement(tokens, close + 1);
      if (next === null) {
        return null;
      }
      index = next;
      continue;
    }
    if (name.value !== 'namespace' && name.value !== 'targetProjectPath') {
      return null;
    }
    const parsed = parseStaticAndroidStringProperty(tokens, index + 1, dsl);
    if (parsed === null) {
      return null;
    }
    if (name.value === 'namespace') {
      if (namespaceSeen || parsed.value !== 'androidbuildmcp.performance') {
        return null;
      }
      namespaceSeen = true;
    } else {
      if (targetProjectPath !== null) {
        return null;
      }
      targetProjectPath = parsed.value;
    }
    const next = nextCanonicalAndroidStatement(tokens, parsed.nextIndex);
    if (next === null) {
      return null;
    }
    index = next;
  }
  return namespaceSeen && compileSdkSeen ? targetProjectPath : null;
}

function parseStaticAndroidStringProperty(
  tokens: readonly GradleToken[],
  start: number,
  dsl: GradleDsl
): { readonly value: string; readonly nextIndex: number } | null {
  let index = start;
  const assigned = tokens[index]?.kind === 'symbol' && tokens[index]?.value === '=';
  if (assigned) {
    index += 1;
  }
  const value = tokens[index];
  if (
    assigned !== (dsl === 'kts') ||
    value?.kind !== 'string' ||
    value.quote !== (dsl === 'kts' ? '"' : "'") ||
    value.interpolated ||
    value.value.includes('\\') ||
    value.value.includes('\r') ||
    value.value.includes('\n')
  ) {
    return null;
  }
  return { value: value.value, nextIndex: index + 1 };
}

/** Require an actual Gradle statement boundary instead of accepting token soup. */
function nextCanonicalAndroidStatement(tokens: readonly GradleToken[], start: number): number | null {
  let index = start;
  let separated = false;
  while (tokens[index]?.kind === 'newline' || tokens[index]?.value === ';') {
    separated = true;
    index += 1;
  }
  return index === tokens.length || separated ? index : null;
}

function matchingBrace(tokens: readonly GradleToken[], openIndex: number): number | null {
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.kind !== 'symbol') {
      continue;
    }
    if (token.value === '{') {
      depth += 1;
    } else if (token.value === '}') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
      if (depth < 0) {
        return null;
      }
    }
  }
  return null;
}

function isCanonicalFixtureCompileSdk(tokens: readonly GradleToken[]): boolean {
  const compact = tokens
    .filter((token) => token.kind !== 'newline')
    .map((token) => token.value)
    .join('');
  return compact === 'version=release(36){minorApiLevel=1}';
}

function hasOnlyStaticBenchmarkTopLevelBlocks(lexed: LexedGradleSource): boolean {
  const blocksByNameIndex = new Map<number, InternalGradleBlock>();
  for (const block of lexed.blocks) {
    if (block.depth === 0) {
      blocksByNameIndex.set(block.nameIndex, block);
    }
  }

  let index = 0;
  while (index < lexed.tokens.length) {
    const token = lexed.tokens[index]!;
    if (token.kind === 'newline' || token.value === ';') {
      index += 1;
      continue;
    }
    const block = blocksByNameIndex.get(index);
    if (
      block === undefined ||
      (block.name !== 'plugins' && block.name !== 'android' && block.name !== 'dependencies')
    ) {
      return false;
    }
    index = block.closeIndex + 1;
  }
  return true;
}

function parseCanonicalLiteralGradleProperty(
  tokens: readonly GradleToken[],
  propertyName: string
): string | null {
  let statements: readonly (readonly GradleToken[])[];
  try {
    statements = splitStatements(tokens);
  } catch {
    return null;
  }
  if (statements.length !== 1) {
    return null;
  }

  const statement = statements[0]!;
  if (statement[0]?.kind !== 'identifier' || statement[0].value !== propertyName) {
    return null;
  }
  let valueIndex = 1;
  if (statement[valueIndex]?.value === '=') {
    valueIndex += 1;
  }
  const value = statement[valueIndex];
  if (value?.kind !== 'string' || value.interpolated || valueIndex + 1 !== statement.length) {
    return null;
  }
  return value.value;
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

function inspectGradleFile(root: string, path: string): ParsedGradleFile {
  const read = readPerformancePathText(root, path);
  if (!read.snapshot.exists || read.text === null) {
    throw new PerformanceGradleError('MISSING_GRADLE_FILE', `Missing Gradle source file: ${path}`);
  }
  const snapshot = read.snapshot;
  if (snapshot.kind !== 'file') {
    throw new PerformanceGradleError('UNSAFE_PATH_KIND', `Expected a regular Gradle source file: ${path}`);
  }
  const dsl: GradleDsl = path.endsWith('.kts') ? 'kts' : 'groovy';
  const lexed = lexGradle(read.text, dsl);
  if (hasLegacyApplyPlugin(lexed.tokens)) {
    throw new PerformanceGradleError('LEGACY_APPLY_PLUGIN', `Legacy apply-plugin syntax is unsupported: ${path}`);
  }
  const pluginBlocks = namedTopLevelBlocks(lexed, ['plugins']);
  const dependencyBlocks = namedTopLevelBlocks(lexed, ['dependencies']);
  if (pluginBlocks.length > 1 || dependencyBlocks.length > 1) {
    throw new PerformanceGradleError('AMBIGUOUS_STATIC_BLOCK', `Expected at most one top-level plugins/dependencies block: ${path}`);
  }
  const plugins = pluginBlocks.length === 1
    ? parseStaticPlugins(lexed.tokens.slice(pluginBlocks[0]!.openIndex + 1, pluginBlocks[0]!.closeIndex), dsl)
    : [];
  const dependencies = dependencyBlocks.length === 1
    ? parseStaticDependencies(lexed.tokens.slice(dependencyBlocks[0]!.openIndex + 1, dependencyBlocks[0]!.closeIndex), dsl)
    : [];
  return freezeGradleFile({
    snapshot,
    dsl,
    source: read.text,
    blocks: freezeArray(lexed.blocks.map(publicBlock)),
    plugins: freezeArray(plugins),
    dependencies: freezeArray(dependencies)
  });
}

function parseStaticSettings(settings: ParsedGradleFile): SettingsLayout {
  return parseClosedStaticSettings(lexGradle(settings.source, settings.dsl), settings.dsl);
}

function requireInspectionPathBudget(includedModuleCount: number): void {
  const estimatedOperations = BASE_INSPECTION_PATH_OPERATIONS +
    MAX_PATH_OPERATIONS_PER_INCLUDED_MODULE * includedModuleCount;
  if (includedModuleCount > MAX_INCLUDED_MODULES || estimatedOperations > MAX_INSPECTION_PATH_OPERATIONS) {
    throw new PerformanceGradleError(
      'INSPECTION_LIMIT_EXCEEDED',
      'Static settings includes exceed the strict inspection path-operation limit.'
    );
  }
}

interface RootPluginCatalog {
  readonly snapshot: PerformancePathSnapshot;
  readonly text: string | null;
}

function readRootPluginCatalog(
  root: string,
  rootBuild: ParsedGradleFile,
  snapshots: PerformancePathSnapshot[]
): RootPluginCatalog | null {
  if (!rootBuild.plugins.some((plugin) => plugin.alias !== null)) {
    return null;
  }
  const catalog = readPerformancePathText(root, join(root, CATALOG_PATH));
  snapshots.push(catalog.snapshot);
  return Object.freeze({ snapshot: catalog.snapshot, text: catalog.text });
}

function resolveRootPluginAliases(
  plugins: readonly GradlePluginDeclaration[],
  catalog: RootPluginCatalog | null
): readonly ResolvedGradlePluginAlias[] {
  const ids = catalog?.text === null || catalog === null
    ? new Map<string, string>()
    : parseCatalogPluginAliases(catalog.text);
  return plugins
    .flatMap((plugin) => plugin.alias === null ? [] : [{ alias: plugin.alias, pluginId: ids.get(plugin.alias) ?? null }])
    .map((entry) => Object.freeze(entry));
}

function resolveRootAgp(
  rootBuild: ParsedGradleFile,
  catalog: RootPluginCatalog | null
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
  if (catalog?.text === null || catalog === null) {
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

/**
 * Resolve only literal version-catalog plugin aliases. Unknown or malformed
 * entries deliberately remain absent so callers can fail closed rather than
 * guessing what an alias applies.
 */
function parseCatalogPluginAliases(source: string): ReadonlyMap<string, string> {
  const aliases = new Map<string, string>();
  const ambiguous = new Set<string>();
  let section = '';

  for (const rawLine of source.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (line.length === 0) {
      continue;
    }
    if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1).trim();
      continue;
    }
    if (section !== 'plugins') {
      continue;
    }
    const equals = line.indexOf('=');
    if (equals === -1) {
      continue;
    }
    const alias = catalogPluginAlias(line.slice(0, equals).trim());
    if (alias === null) {
      continue;
    }
    const pluginId = parseTomlPluginIdInlineTable(line.slice(equals + 1).trim());
    if (pluginId === null || aliases.has(alias) || ambiguous.has(alias)) {
      aliases.delete(alias);
      ambiguous.add(alias);
      continue;
    }
    aliases.set(alias, pluginId);
  }
  return aliases;
}

function catalogPluginAlias(key: string): string | null {
  if (!/^[A-Za-z0-9_.-]+$/.test(key)) {
    return null;
  }
  const segments = key.split(/[_.-]+/);
  if (segments.some((segment) => segment.length === 0)) {
    return null;
  }
  return `libs.plugins.${segments.join('.')}`;
}

function parseTomlPluginIdInlineTable(value: string): string | null {
  if (!value.startsWith('{') || !value.endsWith('}')) {
    return null;
  }
  let id: string | null = null;
  for (const field of splitTomlFields(value.slice(1, -1))) {
    const equals = field.indexOf('=');
    if (equals === -1) {
      return null;
    }
    const key = field.slice(0, equals).trim();
    if (key !== 'id') {
      continue;
    }
    const parsed = parseTomlQuotedString(field.slice(equals + 1).trim());
    if (parsed === null || id !== null) {
      return null;
    }
    id = parsed;
  }
  return id;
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

function parseClosedStaticSettings(lexed: LexedGradleSource, dsl: GradleDsl): SettingsLayout {
  const includes = new Set<string>();
  const projectDirectories = new Map<string, string>();
  const { tokens } = lexed;
  let stage = 0;
  let index = skipStaticSettingsSeparators(tokens, 0);

  while (index < tokens.length) {
    const block = topLevelSettingsBlockAt(lexed, index);
    if (block !== undefined) {
      if (block.name === 'pluginManagement' && stage === 0) {
        parseStaticPluginManagementBlock(lexed, block);
        const nextIndex = nextStaticSettingsItem(tokens, block.closeIndex + 1);
        if (nextIndex === null) {
          unsupportedSettingsGrammar();
        }
        stage = 1;
        index = nextIndex;
        continue;
      }
      if (block.name === 'dependencyResolutionManagement' && stage === 1) {
        parseStaticDependencyResolutionManagementBlock(lexed, block);
        const nextIndex = nextStaticSettingsItem(tokens, block.closeIndex + 1);
        if (nextIndex === null) {
          unsupportedSettingsGrammar();
        }
        stage = 2;
        index = nextIndex;
        continue;
      }
      unsupportedSettingsGrammar();
    }

    const token = tokens[index]!;
    if (
      token.kind === 'identifier' &&
      token.value === 'rootProject' &&
      (stage === 1 || stage === 2)
    ) {
      const nextIndex = parseStaticRootProjectName(tokens, index, dsl);
      if (nextIndex === null) {
        unsupportedSettingsGrammar();
      }
      stage = 3;
      index = nextIndex;
      continue;
    }
    if (
      token.kind === 'identifier' &&
      token.value === 'include' &&
      stage >= 1 &&
      stage <= 4
    ) {
      const parsed = parseClosedStaticInclude(tokens, index, dsl);
      if (parsed === null) {
        throw new PerformanceGradleError(
          'SETTINGS_INCLUDE_UNSUPPORTED',
          'All included modules must use direct top-level literal include declarations.'
        );
      }
      for (const module of parsed.modules) {
        const normalized = parseSingleSegmentStaticSettingsModule(module, 'SETTINGS_INCLUDE_UNSUPPORTED');
        if (includes.has(normalized)) {
          throw new PerformanceGradleError('SETTINGS_INCLUDE_UNSUPPORTED', 'Duplicate static settings inclusion.');
        }
        includes.add(normalized);
      }
      stage = 4;
      index = parsed.nextIndex;
      continue;
    }
    if (
      token.kind === 'identifier' &&
      token.value === 'project' &&
      (stage === 4 || stage === 5)
    ) {
      const parsed = parseClosedProjectDirectoryAssignment(tokens, index, dsl);
      if (parsed === null) {
        throw new PerformanceGradleError(
          'SETTINGS_PROJECT_DIR_UNSUPPORTED',
          'project(...) settings statements must use one direct literal projectDir assignment.'
        );
      }
      addClosedProjectDirectoryMapping(projectDirectories, includes, parsed);
      stage = 5;
      index = parsed.nextIndex;
      continue;
    }
    unsupportedSettingsGrammar();
  }

  if (stage === 0) {
    throw new PerformanceGradleError('PLUGIN_MANAGEMENT_UNSUPPORTED', 'Expected one static pluginManagement block.');
  }
  if (stage < 4) {
    unsupportedSettingsGrammar();
  }
  return {
    includedModules: freezeArray([...includes].sort(compareStrings)),
    projectDirectories
  };
}

function skipStaticSettingsSeparators(tokens: readonly GradleToken[], index: number): number {
  let cursor = index;
  while (isStaticSettingsSeparator(tokens[cursor])) {
    cursor += 1;
  }
  return cursor;
}

function nextStaticSettingsItem(tokens: readonly GradleToken[], index: number): number | null {
  const token = tokens[index];
  if (token === undefined) {
    return index;
  }
  if (!isStaticSettingsSeparator(token)) {
    return null;
  }
  return skipStaticSettingsSeparators(tokens, index);
}

function isStaticSettingsSeparator(token: GradleToken | undefined): boolean {
  return token?.kind === 'newline' || (token?.kind === 'symbol' && token.value === ';');
}

function topLevelSettingsBlockAt(lexed: LexedGradleSource, index: number): InternalGradleBlock | undefined {
  return lexed.blocks.find((block) => block.depth === 0 && block.nameIndex === index);
}

function directSettingsBlockAt(
  lexed: LexedGradleSource,
  parent: InternalGradleBlock,
  index: number
): InternalGradleBlock | undefined {
  return lexed.blocks.find(
    (block) =>
      block.depth === parent.depth + 1 &&
      block.nameIndex === index &&
      block.openIndex > parent.openIndex &&
      block.closeIndex < parent.closeIndex
  );
}

function parseStaticPluginManagementBlock(lexed: LexedGradleSource, block: InternalGradleBlock): void {
  const { tokens } = lexed;
  let index = skipStaticSettingsSeparators(tokens, block.openIndex + 1);
  const repositories = directSettingsBlockAt(lexed, block, index);
  if (
    repositories === undefined ||
    repositories.name !== 'repositories' ||
    !hasStaticRepositoryCalls(tokens, repositories, ['google', 'mavenCentral', 'gradlePluginPortal'])
  ) {
    throw new PerformanceGradleError(
      'PLUGIN_REPOSITORY_UNSUPPORTED',
      'pluginManagement must contain one static repositories block with google().'
    );
  }
  index = skipStaticSettingsSeparators(tokens, repositories.closeIndex + 1);
  if (index !== block.closeIndex) {
    throw new PerformanceGradleError(
      'PLUGIN_MANAGEMENT_UNSUPPORTED',
      'pluginManagement may contain only its static repositories block.'
    );
  }
}

function parseStaticDependencyResolutionManagementBlock(lexed: LexedGradleSource, block: InternalGradleBlock): void {
  const { tokens } = lexed;
  let index = skipStaticSettingsSeparators(tokens, block.openIndex + 1);
  const repositoriesModeEnd = parseStaticRepositoriesMode(tokens, index);
  if (repositoriesModeEnd === null) {
    unsupportedSettingsGrammar();
  }
  index = repositoriesModeEnd;
  const repositories = directSettingsBlockAt(lexed, block, index);
  if (
    repositories === undefined ||
    repositories.name !== 'repositories' ||
    !hasStaticRepositoryCalls(tokens, repositories, ['google', 'mavenCentral'])
  ) {
    unsupportedSettingsGrammar();
  }
  index = skipStaticSettingsSeparators(tokens, repositories.closeIndex + 1);
  if (index !== block.closeIndex) {
    unsupportedSettingsGrammar();
  }
}

function hasStaticRepositoryCalls(
  tokens: readonly GradleToken[],
  block: InternalGradleBlock,
  allowed: readonly string[]
): boolean {
  let statements: readonly (readonly GradleToken[])[];
  try {
    statements = splitStatements(tokens.slice(block.openIndex + 1, block.closeIndex));
  } catch (error: unknown) {
    if (error instanceof PerformanceGradleError) {
      return false;
    }
    throw error;
  }
  if (statements.length === 0) {
    return false;
  }
  const seen = new Set<string>();
  for (const statement of statements) {
    if (
      statement.length !== 3 ||
      statement[0]?.kind !== 'identifier' ||
      statement[1]?.kind !== 'symbol' ||
      statement[1]?.value !== '(' ||
      statement[2]?.kind !== 'symbol' ||
      statement[2]?.value !== ')' ||
      !allowed.includes(statement[0]!.value) ||
      seen.has(statement[0]!.value)
    ) {
      return false;
    }
    seen.add(statement[0]!.value);
  }
  return seen.has('google');
}

function parseStaticRepositoriesMode(tokens: readonly GradleToken[], index: number): number | null {
  if (
    tokens[index]?.kind !== 'identifier' ||
    tokens[index]?.value !== 'repositoriesMode' ||
    tokens[index + 1]?.kind !== 'symbol' ||
    tokens[index + 1]?.value !== '.' ||
    tokens[index + 2]?.kind !== 'identifier' ||
    tokens[index + 2]?.value !== 'set' ||
    tokens[index + 3]?.kind !== 'symbol' ||
    tokens[index + 3]?.value !== '(' ||
    tokens[index + 4]?.kind !== 'identifier' ||
    tokens[index + 4]?.value !== 'RepositoriesMode' ||
    tokens[index + 5]?.kind !== 'symbol' ||
    tokens[index + 5]?.value !== '.' ||
    tokens[index + 6]?.kind !== 'identifier' ||
    tokens[index + 6]?.value !== 'FAIL_ON_PROJECT_REPOS' ||
    tokens[index + 7]?.kind !== 'symbol' ||
    tokens[index + 7]?.value !== ')'
  ) {
    return null;
  }
  return nextStaticSettingsItem(tokens, index + 8);
}

function parseStaticRootProjectName(tokens: readonly GradleToken[], index: number, dsl: GradleDsl): number | null {
  if (
    tokens[index]?.kind !== 'identifier' ||
    tokens[index]?.value !== 'rootProject' ||
    tokens[index + 1]?.kind !== 'symbol' ||
    tokens[index + 1]?.value !== '.' ||
    tokens[index + 2]?.kind !== 'identifier' ||
    tokens[index + 2]?.value !== 'name' ||
    tokens[index + 3]?.kind !== 'symbol' ||
    tokens[index + 3]?.value !== '=' ||
    !isStaticSettingsString(tokens[index + 4], dsl)
  ) {
    return null;
  }
  return nextStaticSettingsItem(tokens, index + 5);
}

function parseClosedStaticInclude(
  tokens: readonly GradleToken[],
  index: number,
  dsl: GradleDsl
): { readonly modules: readonly string[]; readonly nextIndex: number } | null {
  const parsed = parseClosedIncludeArguments(tokens, index + 1, dsl);
  if (parsed === null) {
    return null;
  }
  const nextIndex = nextStaticSettingsItem(tokens, parsed.nextIndex);
  return nextIndex === null ? null : { modules: parsed.modules, nextIndex };
}

function parseClosedIncludeArguments(
  tokens: readonly GradleToken[],
  start: number,
  dsl: GradleDsl
): { readonly modules: readonly string[]; readonly nextIndex: number } | null {
  if (tokens[start]?.kind === 'symbol' && tokens[start]?.value === '(') {
    const close = matchingParen(tokens, start);
    if (close === null) {
      return null;
    }
    const modules = parseStaticSettingsStringList(tokens.slice(start + 1, close), dsl);
    return modules === null ? null : { modules, nextIndex: close + 1 };
  }
  if (dsl === 'kts') {
    return null;
  }
  const modules: string[] = [];
  let index = start;
  let expectValue = true;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (isStaticSettingsSeparator(token)) {
      break;
    }
    if (expectValue) {
      if (!isStaticSettingsString(token, dsl)) {
        return null;
      }
      modules.push(token.value);
      expectValue = false;
    } else if (token.kind === 'symbol' && token.value === ',') {
      expectValue = true;
    } else {
      return null;
    }
    index += 1;
  }
  return modules.length > 0 && !expectValue ? { modules, nextIndex: index } : null;
}

function parseStaticSettingsStringList(tokens: readonly GradleToken[], dsl: GradleDsl): readonly string[] | null {
  const values: string[] = [];
  let expectValue = true;
  for (const token of tokens) {
    if (expectValue) {
      if (!isStaticSettingsString(token, dsl)) {
        return null;
      }
      values.push(token.value);
      expectValue = false;
    } else if (token.kind === 'symbol' && token.value === ',') {
      expectValue = true;
    } else {
      return null;
    }
  }
  return values.length > 0 && !expectValue ? values : null;
}

function isStaticSettingsString(token: GradleToken | undefined, dsl: GradleDsl): token is GradleToken {
  return (
    token?.kind === 'string' &&
    !token.interpolated &&
    !token.value.includes('\\') &&
    !token.value.includes('\r') &&
    !token.value.includes('\n') &&
    (dsl === 'groovy' || token.quote === '"')
  );
}

function parseClosedProjectDirectoryAssignment(
  tokens: readonly GradleToken[],
  index: number,
  dsl: GradleDsl
): { readonly module: string; readonly path: string; readonly nextIndex: number } | null {
  if (
    tokens[index]?.kind !== 'identifier' ||
    tokens[index]?.value !== 'project' ||
    tokens[index + 1]?.kind !== 'symbol' ||
    tokens[index + 1]?.value !== '(' ||
    !isStaticSettingsString(tokens[index + 2], dsl) ||
    tokens[index + 3]?.kind !== 'symbol' ||
    tokens[index + 3]?.value !== ')'
  ) {
    return null;
  }
  let cursor = index + 4;
  if (
    tokens[cursor]?.kind !== 'symbol' ||
    tokens[cursor]?.value !== '.' ||
    tokens[cursor + 1]?.kind !== 'identifier' ||
    tokens[cursor + 1]?.value !== 'projectDir' ||
    tokens[cursor + 2]?.kind !== 'symbol' ||
    tokens[cursor + 2]?.value !== '='
  ) {
    return null;
  }
  cursor += 3;
  if (
    tokens[cursor]?.kind !== 'identifier' ||
    tokens[cursor]?.value !== 'file' ||
    tokens[cursor + 1]?.kind !== 'symbol' ||
    tokens[cursor + 1]?.value !== '(' ||
    !isStaticSettingsString(tokens[cursor + 2], dsl) ||
    tokens[cursor + 3]?.kind !== 'symbol' ||
    tokens[cursor + 3]?.value !== ')'
  ) {
    return null;
  }
  const nextIndex = nextStaticSettingsItem(tokens, cursor + 4);
  if (nextIndex === null) {
    return null;
  }
  return {
    module: tokens[index + 2]!.value,
    path: tokens[cursor + 2]!.value,
    nextIndex
  };
}

function addClosedProjectDirectoryMapping(
  mappings: Map<string, string>,
  includes: ReadonlySet<string>,
  parsed: { readonly module: string; readonly path: string }
): void {
  const module = parseSingleSegmentStaticSettingsModule(parsed.module, 'SETTINGS_PROJECT_DIR_UNSUPPORTED');
  if (!includes.has(module)) {
    throw new PerformanceGradleError(
      'SETTINGS_PROJECT_DIR_UNSUPPORTED',
      'projectDir mappings may target only direct static includes.'
    );
  }
  if (mappings.has(module)) {
    throw new PerformanceGradleError('SETTINGS_PROJECT_DIR_UNSUPPORTED', 'Duplicate projectDir mapping.');
  }
  mappings.set(module, parsed.path);
}

function parseSingleSegmentStaticSettingsModule(value: string, code: string): string {
  const module = parseModulePath(value);
  if (module.indexOf(':', 1) !== -1) {
    throw new PerformanceGradleError(code, 'Nested static settings module paths are unsupported.');
  }
  return module;
}

function unsupportedSettingsGrammar(): never {
  throw new PerformanceGradleError(
    'SETTINGS_GRAMMAR_UNSUPPORTED',
    'Settings must use only the supported static pluginManagement, include, and projectDir grammar.'
  );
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

function requireExactlyOneNamedBlock(file: ParsedGradleFile, name: string, label: string): void {
  const count = file.blocks.filter((block) => block.name === name && isTopLevelBlock(file.source, file.dsl, block)).length;
  if (count !== 1) {
    throw new PerformanceGradleError('AMBIGUOUS_STATIC_BLOCK', `Expected exactly one static ${label} block.`);
  }
}

function isTopLevelBlock(source: string, dsl: GradleDsl, block: StaticGradleBlock): boolean {
  const lexed = lexGradle(source, dsl);
  return lexed.blocks.some((candidate) => candidate.start === block.start && candidate.depth === 0);
}

function hasAndroidApplicationPlugin(plugins: readonly GradlePluginDeclaration[]): boolean {
  return plugins.some(
    (plugin) =>
      !plugin.applyFalse &&
      (plugin.id === 'com.android.application' || plugin.alias === 'libs.plugins.android.application')
  );
}

function parseStaticPlugins(tokens: readonly GradleToken[], dsl: GradleDsl): GradlePluginDeclaration[] {
  const declarations: GradlePluginDeclaration[] = [];
  for (const statement of splitStatements(tokens)) {
    if (statement.length === 0) {
      continue;
    }
    const declaration = parsePluginDeclaration(statement, dsl);
    if (declaration === null) {
      throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'plugins block must contain only static literal id(...) or alias(libs.plugins...) declarations.');
    }
    declarations.push(Object.freeze(declaration));
  }
  return declarations;
}

function parsePluginDeclaration(tokens: readonly GradleToken[], dsl: GradleDsl): GradlePluginDeclaration | null {
  const first = tokens[0];
  if (first?.kind !== 'identifier') {
    return null;
  }
  let index = 1;
  let id: string | null = null;
  let alias: string | null = null;
  if (first.value === 'id') {
    const parsed = parsePluginIdArgument(tokens, index, dsl);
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
    if (candidate?.kind !== 'string' || candidate.interpolated || candidate.quote !== quoteForDsl(dsl)) {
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

function parsePluginIdArgument(
  tokens: readonly GradleToken[],
  start: number,
  dsl: GradleDsl
): { readonly value: string; readonly nextIndex: number } | null {
  if (dsl === 'kts') {
    if (
      tokens[start]?.value !== '(' ||
      tokens[start + 1]?.kind !== 'string' ||
      tokens[start + 1]?.interpolated ||
      tokens[start + 1]?.quote !== '"' ||
      tokens[start + 2]?.value !== ')'
    ) {
      return null;
    }
    return { value: tokens[start + 1]!.value, nextIndex: start + 3 };
  }
  if (tokens[start]?.kind === 'string' && !tokens[start]?.interpolated && tokens[start]?.quote === "'") {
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

function parseStaticDependencies(tokens: readonly GradleToken[], dsl: GradleDsl): GradleDependencyDeclaration[] {
  const dependencies: GradleDependencyDeclaration[] = [];
  for (const statement of splitStatements(tokens)) {
    if (statement.length === 0) {
      continue;
    }
    const parsed = parseDependencyDeclaration(statement, dsl);
    if (parsed === null) {
      throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'dependencies block must contain only static literal dependency declarations.');
    }
    dependencies.push(Object.freeze(parsed));
  }
  return dependencies;
}

function parseDependencyDeclaration(tokens: readonly GradleToken[], dsl: GradleDsl): GradleDependencyDeclaration | null {
  const configuration = tokens[0];
  if (configuration?.kind !== 'identifier') {
    return null;
  }
  const expressionTokens = tokens.slice(1);
  let expressions: readonly StaticExpression[] | null;
  const parenthesized = expressionTokens[0]?.value === '(';
  if (parenthesized !== (dsl === 'kts')) {
    return null;
  }
  if (parenthesized) {
    const close = matchingParen(expressionTokens, 0);
    if (close === null || close !== expressionTokens.length - 1) {
      return null;
    }
    expressions = parseStaticExpressionList(expressionTokens.slice(1, close), dsl);
  } else {
    expressions = parseStaticExpressionList(expressionTokens, dsl);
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

function parseStaticExpressionList(tokens: readonly GradleToken[], dsl: GradleDsl): readonly StaticExpression[] | null {
  const expressions: StaticExpression[] = [];
  let index = 0;
  while (index < tokens.length) {
    const parsed = parseStaticExpression(tokens, index, dsl);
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
  start: number,
  dsl: GradleDsl
): { readonly expression: StaticExpression; readonly nextIndex: number } | null {
  const token = tokens[start];
  if (token?.kind === 'string' && !token.interpolated && token.quote === quoteForDsl(dsl)) {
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
    const args = parseStaticExpressionList(tokens.slice(start + 2, close), dsl);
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

function quoteForDsl(dsl: GradleDsl): '"' | "'" {
  return dsl === 'kts' ? '"' : "'";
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
    if ((token.kind === 'newline' || (token.kind === 'symbol' && token.value === ';')) && parens === 0) {
      if (current.length > 0) {
        statements.push(current);
        current = [];
      }
      continue;
    }
    if (token.kind === 'symbol' && token.value === '(') {
      parens += 1;
    } else if (token.kind === 'symbol' && token.value === ')') {
      parens -= 1;
      if (parens < 0) {
        throw new PerformanceGradleError('COMPUTED_STATIC_BLOCK', 'Unexpected closing parenthesis in static Gradle block.');
      }
    }
    if (token.kind === 'symbol' && (token.value === '{' || token.value === '}')) {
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

function lexGradle(source: string, dsl: GradleDsl = 'kts'): LexedGradleSource {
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
      let commentDepth = 1;
      while (index < source.length && commentDepth > 0) {
        if (source[index] === '/' && source[index + 1] === '*') {
          if (dsl === 'groovy') {
            throw new PerformanceGradleError(
              'GROOVY_NESTED_BLOCK_COMMENT',
              'Nested Groovy block-comment delimiters are unsupported by the strict static scanner.'
            );
          }
          commentDepth += 1;
          index += 2;
          continue;
        }
        if (source[index] === '*' && source[index + 1] === '/') {
          index += 2;
          commentDepth -= 1;
          continue;
        }
        if (source[index] === '\r' || source[index] === '\n') {
          const end = source[index] === '\r' && source[index + 1] === '\n' ? index + 2 : index + 1;
          tokens.push({ kind: 'newline', value: '\n', start: index, end, interpolated: false });
          index = end;
        } else {
          index += 1;
        }
      }
      if (commentDepth !== 0) {
        throw new PerformanceGradleError('GRADLE_SOURCE_INVALID', 'Unterminated Gradle block comment.');
      }
      continue;
    }
    if (character === '/') {
      throw new PerformanceGradleError(
        'AMBIGUOUS_GROOVY_SLASHY',
        'Slash-delimited Groovy strings and regular expressions are unsupported by the strict static scanner.'
      );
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
          interpolated: true,
          quote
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
          interpolated,
          quote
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
    if (token.kind === 'symbol' && token.value === '{') {
      const nameToken = tokens[index - 1];
      const previous = tokens[index - 2];
      const canBeBlock =
        nameToken?.kind === 'identifier' &&
        (previous?.kind !== 'symbol' || previous.value !== '.') &&
        (
          previous === undefined ||
          previous.kind === 'newline' ||
          (previous.kind === 'symbol' && (previous.value === '{' || previous.value === '}' || previous.value === ';'))
        );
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
    if (token.kind === 'symbol' && token.value === '}') {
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

function hasPerformanceOwnershipMarker(source: string): boolean {
  let present = false;
  let collision = false;
  let blockCommentDepth = 0;
  let stringDelimiter: string | null = null;
  let escaped = false;
  let lineStart = 0;

  while (lineStart <= source.length) {
    let lineEnd = lineStart;
    while (lineEnd < source.length && source[lineEnd] !== '\r' && source[lineEnd] !== '\n') {
      lineEnd += 1;
    }

    if (source.slice(lineStart, lineEnd).trim() === `// ${PERFORMANCE_SETUP_MARKER}`) {
      if (blockCommentDepth === 0 && stringDelimiter === null) {
        present = true;
      } else {
        collision = true;
      }
    }

    let cursor = lineStart;
    while (cursor < lineEnd) {
      const character = source[cursor]!;
      if (blockCommentDepth > 0) {
        if (character === '/' && source[cursor + 1] === '*') {
          blockCommentDepth += 1;
          cursor += 2;
        } else if (character === '*' && source[cursor + 1] === '/') {
          blockCommentDepth -= 1;
          cursor += 2;
        } else {
          cursor += 1;
        }
        continue;
      }

      if (stringDelimiter !== null) {
        if (stringDelimiter.length === 3 && source.slice(cursor, cursor + 3) === stringDelimiter) {
          stringDelimiter = null;
          escaped = false;
          cursor += 3;
          continue;
        }
        if (stringDelimiter.length === 1) {
          if (escaped) {
            escaped = false;
          } else if (character === '\\') {
            escaped = true;
          } else if (character === stringDelimiter) {
            stringDelimiter = null;
          }
        }
        cursor += 1;
        continue;
      }

      if (character === '/' && source[cursor + 1] === '/') {
        break;
      }
      if (character === '/' && source[cursor + 1] === '*') {
        blockCommentDepth = 1;
        cursor += 2;
        continue;
      }
      if (character === '"' || character === "'") {
        const tripleDelimiter = character.repeat(3);
        const triple = source.slice(cursor, cursor + 3) === tripleDelimiter;
        stringDelimiter = triple ? tripleDelimiter : character;
        escaped = false;
        cursor += triple ? 3 : 1;
        continue;
      }
      cursor += 1;
    }

    if (lineEnd === source.length) {
      break;
    }
    lineStart = source[lineEnd] === '\r' && source[lineEnd + 1] === '\n' ? lineEnd + 2 : lineEnd + 1;
  }

  if (collision) {
    throw new PerformanceGradleError(
      'OWNERSHIP_MARKER_COLLISION',
      'The performance ownership marker must be a standalone line comment outside strings and block comments.'
    );
  }
  return present;
}

function matchingParen(tokens: readonly GradleToken[], openIndex: number): number | null {
  if (tokens[openIndex]?.kind !== 'symbol' || tokens[openIndex]?.value !== '(') {
    return null;
  }
  let depth = 0;
  for (let index = openIndex; index < tokens.length; index += 1) {
    if (tokens[index]?.kind === 'symbol' && tokens[index]?.value === '(') {
      depth += 1;
    } else if (tokens[index]?.kind === 'symbol' && tokens[index]?.value === ')') {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return null;
}

function assertContainedPath(root: string, candidate: string): string {
  const path = resolve(candidate);
  if (!isInsideOrSame(root, path)) {
    throw new PerformanceGradleError('PATH_OUTSIDE_PROJECT_ROOT', `Path escapes the project root: ${candidate}`);
  }
  return path;
}

interface SecureMissingPathRead {
  readonly exists: false;
}

interface SecureExistingPathRead {
  readonly exists: true;
  readonly kind: PerformancePathKind;
  readonly dev: string;
  readonly ino: string;
  readonly mode: number;
  readonly size: number;
  readonly sha256: string | null;
  readonly buffer: Buffer | null;
}

type SecurePathRead = SecureMissingPathRead | SecureExistingPathRead;

/**
 * Node's fs API does not expose openat(2). On POSIX, this isolated helper
 * obtains a descriptor-anchored CWD for each directory only after lstat/fstat
 * identity agreement, then opens the final regular file with O_NOFOLLOW. A
 * parent-directory rename or symlink swap therefore fails before any file
 * content is read. Windows is deliberately fail-closed below.
 */
const SECURE_PATH_READER_SOURCE = String.raw`
const fs = require('node:fs');
const crypto = require('node:crypto');

class ReaderError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function fail(code, message) {
  throw new ReaderError(code, message);
}

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function nodeMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function nodeCode(error) {
  return error && typeof error === 'object' && typeof error.code === 'string' ? error.code : null;
}

function snapshot(stats, kind, buffer) {
  if (stats.size > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('FILE_TOO_LARGE', 'Path size exceeds the JSON-safe range.');
  }
  return {
    dev: String(stats.dev),
    ino: String(stats.ino),
    mode: Number(stats.mode),
    size: Number(stats.size),
    kind,
    sha256: kind === 'file' ? crypto.createHash('sha256').update(buffer).digest('hex') : null
  };
}

function checkedCurrentDirectory(expected) {
  let descriptor;
  try {
    descriptor = fs.openSync('.', fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    const actual = fs.fstatSync(descriptor, { bigint: true });
    if (!actual.isDirectory() || !sameIdentity(expected, actual)) {
      fail('STALE_PATH', 'Directory identity changed while descending.');
    }
    return actual;
  } finally {
    if (descriptor !== undefined) {
      fs.closeSync(descriptor);
    }
  }
}

function inspect() {
  const root = process.argv[1];
  const parts = JSON.parse(process.argv[2]);
  const includeText = process.argv[3] === 'text';
  const maxBytes = Number(process.argv[4]);
  if (!Array.isArray(parts) || parts.some((part) => typeof part !== 'string' || part.length === 0 || part === '.' || part === '..' || part.includes('/'))) {
    fail('PATH_OUTSIDE_PROJECT_ROOT', 'Invalid project-relative path components.');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || typeof fs.constants.O_NOFOLLOW !== 'number' || typeof fs.constants.O_DIRECTORY !== 'number') {
    fail('SECURE_TRAVERSAL_UNAVAILABLE', 'The runtime lacks the no-follow directory traversal primitives required for inspection.');
  }

  let rootStats;
  try {
    rootStats = fs.lstatSync(root, { bigint: true });
  } catch (error) {
    fail('INVALID_PROJECT_ROOT', 'Unable to inspect project root: ' + nodeMessage(error));
  }
  if (rootStats.isSymbolicLink()) {
    fail('SYMLINK_REJECTED', 'Refusing project-root symlink.');
  }
  if (!rootStats.isDirectory()) {
    fail('INVALID_PROJECT_ROOT', 'Expected a project root directory.');
  }

  try {
    process.chdir(root);
  } catch (error) {
    fail('INVALID_PROJECT_ROOT', 'Unable to enter project root: ' + nodeMessage(error));
  }
  checkedCurrentDirectory(rootStats);
  if (parts.length === 0) {
    return { ok: true, exists: true, snapshot: snapshot(rootStats, 'directory', null) };
  }

  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    let initial;
    try {
      initial = fs.lstatSync(part, { bigint: true });
    } catch (error) {
      if (nodeCode(error) === 'ENOENT') {
        return { ok: true, exists: false };
      }
      fail('PROJECT_READ_FAILED', 'Unable to inspect project path: ' + nodeMessage(error));
    }
    if (initial.isSymbolicLink()) {
      fail('SYMLINK_REJECTED', 'Refusing symlinked project path.');
    }
    const isLast = index === parts.length - 1;
    if (!isLast) {
      if (!initial.isDirectory()) {
        fail('UNSAFE_PATH_KIND', 'Expected a directory path component.');
      }
      try {
        process.chdir(part);
      } catch (error) {
        fail('PROJECT_READ_FAILED', 'Unable to enter project path component: ' + nodeMessage(error));
      }
      checkedCurrentDirectory(initial);
      continue;
    }

    if (initial.isDirectory()) {
      try {
        process.chdir(part);
      } catch (error) {
        fail('PROJECT_READ_FAILED', 'Unable to enter project directory: ' + nodeMessage(error));
      }
      const actual = checkedCurrentDirectory(initial);
      return { ok: true, exists: true, snapshot: snapshot(actual, 'directory', null) };
    }
    if (!initial.isFile()) {
      fail('UNSAFE_PATH_KIND', 'Expected a regular file or directory.');
    }
    if (initial.size > BigInt(maxBytes)) {
      fail('FILE_TOO_LARGE', 'Refusing source larger than the configured limit.');
    }
    let descriptor;
    try {
      descriptor = fs.openSync(part, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      const opened = fs.fstatSync(descriptor, { bigint: true });
      if (!opened.isFile() || !sameIdentity(initial, opened)) {
        fail('STALE_PATH', 'File identity changed while opening.');
      }
      if (opened.size > BigInt(maxBytes)) {
        fail('FILE_TOO_LARGE', 'Refusing source larger than the configured limit.');
      }
      const buffer = fs.readFileSync(descriptor);
      const finalStats = fs.fstatSync(descriptor, { bigint: true });
      if (!sameIdentity(opened, finalStats) || finalStats.size !== opened.size) {
        fail('STALE_PATH', 'File changed during inspection.');
      }
      return {
        ok: true,
        exists: true,
        snapshot: snapshot(finalStats, 'file', buffer),
        bufferBase64: includeText ? buffer.toString('base64') : null
      };
    } finally {
      if (descriptor !== undefined) {
        fs.closeSync(descriptor);
      }
    }
  }
  fail('PROJECT_READ_FAILED', 'Secure traversal did not reach a path result.');
}

try {
  process.stdout.write(JSON.stringify(inspect()));
} catch (error) {
  const code = error instanceof ReaderError ? error.code : 'PROJECT_READ_FAILED';
  process.stdout.write(JSON.stringify({ ok: false, code, message: nodeMessage(error) }));
}
`;

function securelyReadPerformancePath(root: string, path: string, includeText: boolean): SecurePathRead {
  if (process.platform === 'win32') {
    throw new PerformanceGradleError(
      'SECURE_TRAVERSAL_UNAVAILABLE',
      'Secure descriptor-anchored project traversal is unavailable on this platform; inspection fails closed.'
    );
  }
  const relativePath = relative(root, path);
  const parts = relativePath.length === 0 ? [] : relativePath.split(sep).filter(Boolean);
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=commonjs',
      '--eval',
      SECURE_PATH_READER_SOURCE,
      root,
      JSON.stringify(parts),
      includeText ? 'text' : 'snapshot',
      String(MAX_TEXT_FILE_BYTES)
    ],
    {
      encoding: 'utf8',
      maxBuffer: Math.ceil(MAX_TEXT_FILE_BYTES * 4 / 3) + 64 * 1024
    }
  );
  if (child.error !== undefined || child.status !== 0) {
    throw new PerformanceGradleError(
      'SECURE_TRAVERSAL_UNAVAILABLE',
      `Unable to start secure project traversal: ${child.error === undefined ? child.stderr : errorMessage(child.error)}`
    );
  }
  const output = child.stdout;
  let parsed: unknown;
  try {
    parsed = JSON.parse(output) as unknown;
  } catch {
    throw new PerformanceGradleError('SECURE_TRAVERSAL_UNAVAILABLE', 'Secure project traversal returned an invalid response.');
  }
  return parseSecurePathRead(parsed, includeText);
}

function parseSecurePathRead(value: unknown, includeText: boolean): SecurePathRead {
  if (!isRecord(value) || value.ok !== true && value.ok !== false) {
    throw new PerformanceGradleError('SECURE_TRAVERSAL_UNAVAILABLE', 'Secure project traversal returned an invalid result.');
  }
  if (value.ok === false) {
    const code = typeof value.code === 'string' && /^[A-Z_]+$/.test(value.code) ? value.code : 'PROJECT_READ_FAILED';
    const message = typeof value.message === 'string' ? value.message : 'Secure project traversal rejected the path.';
    throw new PerformanceGradleError(code, message);
  }
  if (value.exists === false) {
    return Object.freeze({ exists: false });
  }
  if (value.exists !== true || !isRecord(value.snapshot)) {
    throw new PerformanceGradleError('SECURE_TRAVERSAL_UNAVAILABLE', 'Secure project traversal returned an invalid path snapshot.');
  }
  const snapshot = value.snapshot;
  const kind = snapshot.kind === 'file' || snapshot.kind === 'directory' ? snapshot.kind : null;
  if (
    kind === null ||
    typeof snapshot.dev !== 'string' || !/^[0-9]+$/.test(snapshot.dev) ||
    typeof snapshot.ino !== 'string' || !/^[0-9]+$/.test(snapshot.ino) ||
    typeof snapshot.mode !== 'number' || !Number.isSafeInteger(snapshot.mode) || snapshot.mode < 0 ||
    typeof snapshot.size !== 'number' || !Number.isSafeInteger(snapshot.size) || snapshot.size < 0 ||
    !(snapshot.sha256 === null || typeof snapshot.sha256 === 'string' && /^[a-f0-9]{64}$/.test(snapshot.sha256))
  ) {
    throw new PerformanceGradleError('SECURE_TRAVERSAL_UNAVAILABLE', 'Secure project traversal returned malformed snapshot data.');
  }
  let buffer: Buffer | null = null;
  if (includeText) {
    if (kind !== 'file' || typeof value.bufferBase64 !== 'string') {
      throw new PerformanceGradleError('SECURE_TRAVERSAL_UNAVAILABLE', 'Secure project traversal omitted file content.');
    }
    buffer = Buffer.from(value.bufferBase64, 'base64');
    if (buffer.byteLength !== snapshot.size) {
      throw new PerformanceGradleError('SECURE_TRAVERSAL_UNAVAILABLE', 'Secure project traversal returned inconsistent file content.');
    }
  }
  return Object.freeze({
    exists: true,
    kind,
    dev: snapshot.dev,
    ino: snapshot.ino,
    mode: snapshot.mode,
    size: snapshot.size,
    sha256: snapshot.sha256,
    buffer
  });
}

function snapshotFromSecureRead(path: string, read: SecureExistingPathRead): ExistingPerformancePathSnapshot {
  return {
    path,
    exists: true,
    kind: read.kind,
    dev: read.dev,
    ino: read.ino,
    mode: read.mode,
    size: read.size,
    sha256: read.sha256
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

function freezeGradleFile(file: ParsedGradleFile): ParsedGradleFile {
  return Object.freeze({
    ...file,
    blocks: freezeArray(file.blocks),
    plugins: freezeArray(file.plugins),
    dependencies: freezeArray(file.dependencies)
  });
}

function publicGradleFile(file: ParsedGradleFile): InspectedGradleFile {
  return Object.freeze({
    snapshot: file.snapshot,
    dsl: file.dsl,
    plugins: freezeArray(file.plugins),
    dependencies: freezeArray(file.dependencies)
  });
}

function freezeBenchmarkBuild(value: PerformanceBenchmarkBuildInspection): PerformanceBenchmarkBuildInspection {
  return Object.freeze({
    ...value,
    plugins: freezeArray(value.plugins),
    dependencies: freezeArray(value.dependencies)
  });
}

function freezeAccepted(value: AcceptedPerformanceGradleInspection): AcceptedPerformanceGradleInspection {
  return Object.freeze({
    ...value,
    rootPluginAliases: freezeArray(value.rootPluginAliases),
    ownershipMarkers: Object.freeze({ ...value.ownershipMarkers }),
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

function isInside(root: string, candidate: string): boolean {
  return isInsideOrSame(root, candidate) && candidate !== root;
}

function isInsideOrSame(root: string, candidate: string): boolean {
  const relativePath = relative(root, candidate);
  return relativePath === '' || (!relativePath.startsWith(`..${sep}`) && relativePath !== '..' && !isAbsolute(relativePath));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeInspectionError(error: unknown): PerformanceGradleError {
  const code = error instanceof PerformanceGradleError ? error.code : 'PROJECT_INSPECTION_FAILED';
  return new PerformanceGradleError(code, `Strict Gradle inspection rejected the project (${code}).`);
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
