import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createServer } from '../src/index.js';
import { SCAFFOLD_VERSIONS } from '../src/project/scaffold.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const task5PublicPaths = [
  'skills/ios-to-android-port/SKILL.md',
  'skills/ios-to-android-port/references/workflow.md',
  'skills/ios-to-android-port/references/port-manifest.md',
  'docs/porting/build-ios-apps-cooperation.md',
  'README.md',
  '.codex-plugin/plugin.json'
] as const;

const requiredRouteLines = [
  'source inventory',
  '-> Build iOS Apps capture or supplied-screenshot fallback',
  '-> app-owned/platform-owned split',
  '-> outputDir port manifest',
  '-> one vertical slice',
  '-> Android doctor/project/session/emulator',
  '-> Compose/refactor/conditional-glass implementation',
  '-> build/install/launch',
  '-> screenshot and fresh hierarchy',
  '-> representative interaction and second evidence state',
  '-> intentional-difference record',
  '-> next slice only after evidence review'
] as const;

const requiredRouteGateMarkers = [
  'Inventory reachable source screens',
  'When Build iOS Apps is installed',
  'Record the app-owned/platform-owned split before implementation.',
  'Create the lightweight manifest below the session `outputDir`.',
  'Select exactly one vertical slice',
  'Use [android-project-scaffolding]',
  'Implement the slice with [android-compose-ui-patterns]',
  'call `assemble_debug`, `find_apk`, `install_apk`, and `launch_app` separately',
  'Recreate the initial state, then call `screenshot` and `dump_ui_hierarchy`',
  'Exercise one representative interaction',
  'Review both Android states against their source evidence.'
] as const;

const portManifestTemplate = `portVersion: 1
portId: dokilabs-settings-detail
source:
  root: /absolute/path/to/frontend2/IOS
  evidenceMode: build-ios-apps # or supplied-screenshots
  device: iPhone simulator name
target:
  root: /absolute/path/to/temporary/android/project
  avdName: phase2_api36
  orientation: portrait
  locale: ko-KR
  theme: light
  fontScale: 1.0
slices:
  - id: settings-detail
    sourceFiles: []
    sourceStates:
      - id: settings-detail-initial
        artifact: /absolute/path/to/source-initial.png
      - id: settings-detail-scrolled
        artifact: /absolute/path/to/source-scrolled.png
    appOwned:
      layout: []
      color: []
      typography: []
      content: []
      motion: []
    platformOwned: []
    implementationFiles: []
    interactions: []
    liquidGlass: not-present # not-present | required | fallback
    verification:
      build: pending
      launch: pending
      initialArtifact: null
      interactedArtifact: null
      hierarchyArtifacts: []
    intentionalDifferences: []`;

const installedCooperationPath =
  'SwiftUI source -> Simulator evidence -> port manifest -> Compose target -> Android evidence';
const suppliedEvidenceCooperationPath =
  'SwiftUI source + supplied screenshots/state notes -> port manifest -> Compose target -> Android evidence';

const requiredPublicAndroidTools = [
  'android_doctor',
  'scaffold_compose_app',
  'set_session_defaults',
  'detect_project',
  'assemble_debug',
  'find_apk',
  'ensure_emulator',
  'stop_emulator',
  'clear_session_defaults',
  'install_apk',
  'launch_app',
  'screenshot',
  'dump_ui_hierarchy',
  'find_ui_element',
  'tap_element',
  'type_text',
  'swipe',
  'press_key'
] as const;

const deferredAndroidTools = [
  'compare_screenshots',
  'record_screen',
  'snapshot_ui',
  'wait_for_ui',
  'build_install_launch',
  'run_android_tests'
] as const;

const prohibitedDiscoveryClaims = [
  'full product parity',
  'automated pixel comparison',
  'Play publishing',
  'WebRTC'
] as const;

const advanceGateClauses = [
  'Open the next slice only when the current manifest records:',
  'build and launch success;',
  'the initial Android screenshot and fresh hierarchy;',
  'the representative interaction and resulting screenshot plus fresh hierarchy;',
  'the app-owned/platform-owned split;',
  'the implementation files and interaction used; and',
  'reviewed intentional differences, including Android-native substitutions.'
] as const;

const pluginInterfaceClauses = {
  shortDescription: 'evidence-backed iOS-to-Android porting',
  longDescription: 'port reviewed SwiftUI slices',
  defaultPrompt: 'port one evidence-backed SwiftUI vertical slice to Android'
} as const;

function skillPath(name: string, relativePath = 'SKILL.md'): string {
  return resolve(repositoryRoot, 'skills', name, relativePath);
}

function readSkill(name: string, relativePath = 'SKILL.md'): string {
  return readFileSync(skillPath(name, relativePath), 'utf8');
}

function readRepositoryFile(relativePath: string): string {
  return readFileSync(resolve(repositoryRoot, relativePath), 'utf8');
}

function expectReferenceLinksToExist(name: string): void {
  const skill = readSkill(name);
  const links = [...skill.matchAll(/\]\((references\/[^)#]+)(?:#[^)]+)?\)/g)].map(
    (match) => match[1]!
  );
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    expect(existsSync(skillPath(name, link))).toBe(true);
  }
}

function markdownSection(markdown: string, heading: string): string {
  const marker = `## ${heading}`;
  const start = markdown.indexOf(marker);
  if (start === -1) {
    throw new Error(`Missing Markdown section: ${heading}`);
  }

  const bodyStart = start + marker.length;
  const nextHeading = markdown.indexOf('\n## ', bodyStart);
  return markdown.slice(bodyStart, nextHeading === -1 ? markdown.length : nextHeading);
}

function normalizeProse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function expectContractClauses(markdown: string, clauses: string[]): void {
  const normalizedMarkdown = normalizeProse(markdown);
  for (const clause of clauses) {
    expect(normalizedMarkdown).toContain(normalizeProse(clause));
  }
}

function expectContractClausesInOrder(markdown: string, clauses: string[]): void {
  const normalizedMarkdown = normalizeProse(markdown);
  let cursor = 0;

  for (const clause of clauses) {
    const normalizedClause = normalizeProse(clause);
    const index = normalizedMarkdown.indexOf(normalizedClause, cursor);
    expect(index, `Expected contract clause in order: ${normalizedClause}`).toBeGreaterThanOrEqual(0);
    cursor = index + normalizedClause.length;
  }
}

function codeFenceContents(markdown: string, language: string): string[] {
  return [...markdown.matchAll(/^```([A-Za-z0-9_-]+)[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```[^\S\r\n]*$/gm)]
    .filter((match) => match[1] === language)
    .map((match) => match[2]!.replace(/\r\n/g, '\n').trim());
}

function textFenceLines(markdown: string): string[] {
  const fence = codeFenceContents(markdown, 'text')[0];
  if (!fence) {
    throw new Error('Expected a text code fence');
  }
  return fence.split('\n');
}

function markdownOrderedListItems(markdown: string): Array<{ number: number; text: string }> {
  return [...markdown.matchAll(/^(\d+)\.\s+(.+)$/gm)].map((match) => ({
    number: Number(match[1]),
    text: match[2]!
  }));
}

function markdownLinkTargets(markdown: string): string[] {
  return [...markdown.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)].map((match) => {
    const rawTarget = match[1]!.trim().split(/\s+["']/)[0]!;
    const target = rawTarget.startsWith('<') && rawTarget.endsWith('>')
      ? rawTarget.slice(1, -1)
      : rawTarget;
    return target.split('#')[0]!;
  });
}

function markdownHeadings(markdown: string, level: number): string[] {
  const prefix = '#'.repeat(level);
  return [...markdown.matchAll(new RegExp(`^${prefix}\\s+(.+)$`, 'gm'))].map(
    (match) => match[1]!.trim()
  );
}

function readTask5PublicFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const relativePath of task5PublicPaths) {
    files[relativePath] = readRepositoryFile(relativePath);
  }
  return files;
}

function expectLocalMarkdownLinksToExist(relativePath: string): void {
  const sourcePath = resolve(repositoryRoot, relativePath);
  for (const target of markdownLinkTargets(readRepositoryFile(relativePath))) {
    if (!target || target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue;
    }

    expect(
      existsSync(resolve(dirname(sourcePath), target)),
      `Missing local Markdown target ${target} from ${relativePath}`
    ).toBe(true);
  }
}

function requiredRouteContractViolations(markdown: string): string[] {
  const violations: string[] = [];
  let route: string;

  try {
    route = markdownSection(markdown, 'Required Route');
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }

  const routeFences = codeFenceContents(route, 'text');
  if (routeFences.length !== 1) {
    violations.push(`Required Route must contain exactly one text fence; found ${routeFences.length}.`);
  } else {
    const actualRouteLines = routeFences[0]!.split('\n');
    if (
      actualRouteLines.length !== requiredRouteLines.length ||
      actualRouteLines.some((line, index) => line !== requiredRouteLines[index])
    ) {
      violations.push('Required Route text fence must match the approved sequence.');
    }
  }

  const gates = markdownOrderedListItems(route);
  if (gates.length !== requiredRouteGateMarkers.length) {
    violations.push(`Required Route must contain exactly 11 numbered gates; found ${gates.length}.`);
  }

  for (const [index, marker] of requiredRouteGateMarkers.entries()) {
    const gate = gates[index];
    if (!gate || gate.number !== index + 1) {
      violations.push(`Required Route gate ${index + 1} is missing or out of order.`);
      continue;
    }
    if (!normalizeProse(gate.text).includes(normalizeProse(marker))) {
      violations.push(`Required Route gate ${index + 1} is missing marker: ${marker}`);
    }
  }

  return violations;
}

function portManifestContractViolations(markdown: string): string[] {
  const violations: string[] = [];
  const yamlFences = codeFenceContents(markdown, 'yaml');

  if (yamlFences.length !== 1) {
    violations.push(`Port manifest reference must contain exactly one YAML fence; found ${yamlFences.length}.`);
  } else if (yamlFences[0] !== portManifestTemplate) {
    violations.push('Port manifest YAML fence must match the complete approved template.');
  }

  const locationClauses = [
    'Create the manifest at `<outputDir>/ports/<portId>/port-manifest.yaml` by default, where `outputDir` is the explicit session output directory.',
    'Do not place a manifest in either product repository unless the user asks.'
  ];
  const normalizedMarkdown = normalizeProse(markdown);
  for (const clause of locationClauses) {
    if (!normalizedMarkdown.includes(normalizeProse(clause))) {
      violations.push(`Port manifest storage rule is missing: ${clause}`);
    }
  }

  return violations;
}

function registeredToolNames(): Set<string> {
  const server = createServer() as unknown as { _registeredTools: Record<string, unknown> };
  return new Set(Object.keys(server._registeredTools));
}

// Known capabilities are classified per sentence/line occurrence. Explicit
// negative, unavailable, unsupported, and deferred contexts are exclusions.
function claimContexts(content: string): string[] {
  return [...content.matchAll(/[^.!?\n]+(?:[.!?]+|$)/g)]
    .map((match) => match[0].trim())
    .filter(Boolean);
}

function normalizeOccurrenceContext(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_]+/g, ' ').trim();
}

function occurrencePattern(term: string): string {
  return normalizeOccurrenceContext(term).replace(/\s+/g, '\\s+');
}

function hasOccurrence(context: string, term: string): boolean {
  return new RegExp(`(?:^|\\s)${occurrencePattern(term)}(?:$|\\s)`).test(
    normalizeOccurrenceContext(context)
  );
}

function isExplicitlyExcludedOccurrence(context: string, term: string): boolean {
  const normalized = normalizeOccurrenceContext(context);
  const occurrence = occurrencePattern(term);
  const before = `(?:^|\\s)(?:(?:do|does|did|will|would|must|should|can)\\s+not|cannot|never|without|no)(?:\\s+[a-z0-9_]+){0,8}\\s+${occurrence}(?:$|\\s)`;
  const statusAfter = `(?:^|\\s)${occurrence}(?:\\s+[a-z0-9_]+){0,4}\\s+(?:unavailable|unsupported|deferred|not\\s+(?:available|supported|promised|guaranteed))(?:$|\\s)`;
  const statusBefore = `(?:^|\\s)(?:unavailable|unsupported|deferred)(?:\\s+[a-z0-9_]+){0,4}\\s+${occurrence}(?:$|\\s)`;
  return [before, statusAfter, statusBefore].some((pattern) => new RegExp(pattern).test(normalized));
}

function occurrenceClaimViolations(
  files: Record<string, string>,
  terms: readonly string[],
  label: string
): string[] {
  const violations = new Set<string>();
  for (const [relativePath, content] of Object.entries(files)) {
    for (const context of claimContexts(content)) {
      for (const term of terms) {
        if (hasOccurrence(context, term) && !isExplicitlyExcludedOccurrence(context, term)) {
          violations.add(`${label} in ${relativePath}: ${term.toLowerCase()}`);
        }
      }
    }
  }
  return [...violations];
}

// Unknown names are intentionally limited to imperative snake_case commands.
function affirmativeCommandToolClaims(content: string): string[] {
  const pattern = /\b(?:(do|does|did|must|should|can|will)[ \t]+not[ \t]+|(never)[ \t]+)?(?:call|run|use|invoke)[ \t]+`?([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`?/gi;
  return [...content.matchAll(pattern)]
    .filter((match) => !match[1] && !match[2])
    .map((match) => match[3]!.toLowerCase());
}

function publicToolContractViolations(
  files: Record<string, string>,
  registryTools: Set<string>
): string[] {
  const violations = occurrenceClaimViolations(files, deferredAndroidTools, 'Deferred tool claim');
  const deferredTools = new Set<string>(deferredAndroidTools);
  const publicContent = Object.values(files).join('\n');

  if (registryTools.size !== 38) {
    violations.push(`Expected exactly 38 registered MCP tools; found ${registryTools.size}.`);
  }

  for (const [relativePath, content] of Object.entries(files)) {
    for (const claim of new Set(affirmativeCommandToolClaims(content))) {
      if (!registryTools.has(claim) && !deferredTools.has(claim)) {
        violations.push(`Unregistered Android tool claim in ${relativePath}: ${claim}`);
      }
    }
  }

  for (const requiredTool of requiredPublicAndroidTools) {
    if (!registryTools.has(requiredTool)) {
      violations.push(`Required Android tool is not registered: ${requiredTool}`);
    }
    if (!publicContent.includes(`\`${requiredTool}\``)) {
      violations.push(`Missing current Android tool reference: ${requiredTool}`);
    }
  }

  return violations;
}

function prohibitedDiscoveryClaimViolations(files: Record<string, string>): string[] {
  return occurrenceClaimViolations(files, prohibitedDiscoveryClaims, 'Prohibited discovery claim');
}

function advanceGateContractViolations(workflow: string): string[] {
  const advanceGate = markdownSection(workflow, 'Advance Gate');
  return advanceGateClauses.filter(
    (clause) => !normalizeProse(advanceGate).includes(normalizeProse(clause))
  );
}

function pluginInterfaceContractViolations(manifestText: string): string[] {
  const pluginInterface = (JSON.parse(manifestText) as {
    interface?: Record<string, unknown>;
  }).interface ?? {};

  return Object.entries(pluginInterfaceClauses).flatMap(([field, clause]) => {
    const rawValue = pluginInterface[field];
    const values = Array.isArray(rawValue) ? rawValue : [rawValue];
    return values.some((value) => typeof value === 'string' && value.includes(clause))
      ? []
      : [`Plugin interface ${field} must include: ${clause}`];
  });
}

describe('lean porting skills', () => {
  it('has valid metadata and reference links', () => {
    const skill = readSkill('android-project-scaffolding');
    expect(skill).toContain('name: android-project-scaffolding');
    expectReferenceLinksToExist('android-project-scaffolding');
  });

  it('requires exactly one destination branch after Android diagnosis', () => {
    const route = markdownSection(readSkill('android-project-scaffolding'), 'Route');
    const branchLabels = [...route.matchAll(/^\s*- \*\*([^*]+):\*\*/gm)].map(
      (match) => match[1]
    );

    expect(branchLabels).toEqual([
      'Existing Gradle project',
      'New project destination',
      'Non-empty non-project destination'
    ]);
    expectContractClauses(route, [
      'Run `android_doctor` before changing project files.',
      'After `android_doctor`, inspect the requested destination read-only.',
      'Then choose exactly one of the following destination branches.',
      'After taking a branch, stop routing; never fall through to another branch.'
    ]);
  });

  it('keeps a valid existing Gradle project out of new-project handling', () => {
    const route = markdownSection(readSkill('android-project-scaffolding'), 'Route');

    expectContractClauses(route, [
      'If Gradle files exist, run `detect_project` to determine whether they form a valid project.',
      '**Existing Gradle project:** When `detect_project` confirms a valid project, preserve the existing wrapper, module layout, dependency catalog, theme, and SDK policy.',
      'A valid existing Gradle project may be non-empty; do not apply the new-project empty-destination rule to it, and never call `scaffold_compose_app` for it.'
    ]);
  });

  it('scaffolds only safe new destinations and refuses other contents in place', () => {
    const route = markdownSection(readSkill('android-project-scaffolding'), 'Route');

    expectContractClauses(route, [
      '**New project destination:** Only when no valid existing Gradle project exists and the destination is missing or an empty real directory, call `scaffold_compose_app` with explicit `destination`, `projectName`, `applicationId`, and optional `packageName`.',
      '**Non-empty non-project destination:** If the destination is non-empty and `detect_project` does not confirm a valid existing Gradle project, refuse it in place.',
      'Never move, rename, back up, delete, empty, or merge its contents to force scaffolding.'
    ]);
  });

  it('forbids automatic environment changes and keeps machine data local', () => {
    const skill = readSkill('android-project-scaffolding');
    const route = markdownSection(skill, 'Route');
    const safetyGates = markdownSection(skill, 'Safety Gates');

    expectContractClauses(route, [
      'Call `set_session_defaults` only after project, module, application ID, AVD, and output directory are known.',
      'Build the untouched scaffold before feature work.'
    ]);
    expectContractClauses(safetyGates, [
      'Do not automatically accept SDK licenses or install Android Studio, SDK packages, a JDK, or Gradle.',
      'Report `android_doctor` findings and obtain explicit user approval before environment changes.',
      '`local.properties`, environment variables, and untracked local configuration own machine paths and secrets.',
      'Generated Gradle and Kotlin files never do, and no scaffold-generated tracked file may contain credentials or machine-specific paths.'
    ]);
  });

  it('keeps the documented locked defaults synchronized with SCAFFOLD_VERSIONS', () => {
    const contract = readSkill(
      'android-project-scaffolding',
      'references/template-contract.md'
    );
    const lockedDefaults = markdownSection(contract, 'Locked Defaults');

    expectContractClauses(lockedDefaults, ['`SCAFFOLD_VERSIONS` is the source of truth.']);
    expect(textFenceLines(lockedDefaults)).toEqual([
      `Gradle ${SCAFFOLD_VERSIONS.gradle}`,
      `Android Gradle Plugin ${SCAFFOLD_VERSIONS.agp}`,
      `Kotlin ${SCAFFOLD_VERSIONS.kotlin}`,
      `Compose BOM ${SCAFFOLD_VERSIONS.composeBom}`,
      `Media3 ${SCAFFOLD_VERSIONS.media3}`,
      `compileSdk ${SCAFFOLD_VERSIONS.compileSdk}`,
      `targetSdk ${SCAFFOLD_VERSIONS.targetSdk}`,
      `minSdk ${SCAFFOLD_VERSIONS.minSdk}`,
      `JDK ${SCAFFOLD_VERSIONS.jdk}`
    ]);
  });

  it('routes Compose translation through focused references', () => {
    const skill = readSkill('android-compose-ui-patterns');
    for (const topic of [
      'App shell', 'Navigation', 'State and effects', 'Lists and pagers',
      'Forms and focus', 'Motion', 'Accessibility', 'Media3', 'Verification'
    ]) {
      expect(skill).toContain(topic);
    }
    expect(skill.split('\n').length).toBeLessThanOrEqual(180);
    expectReferenceLinksToExist('android-compose-ui-patterns');
  });

  it('rethrows coroutine cancellation before rendering load failures', () => {
    const restoration = markdownSection(
      readSkill('android-compose-ui-patterns', 'references/state-navigation.md'),
      'Restoration And Route Ownership'
    );
    const cancellationCatch = restoration.match(
      /catch \(cancelled: CancellationException\) \{([\s\S]*?)\}\s*catch \(error: Exception\)/
    );

    expect(cancellationCatch).not.toBeNull();
    expect(cancellationCatch![1]).toContain('throw cancelled');
    expect(cancellationCatch![1]).not.toContain('ScreenState');
    expectContractClauses(restoration, [
      '`CancellationException` is coroutine control flow: always rethrow it before mapping other failures to renderable error state.'
    ]);
  });

  it('separates Media3 user playback intent from actual playback and gating', () => {
    const media = readSkill('android-compose-ui-patterns', 'references/media3.md');

    expectContractClauses(media, [
      'enum class PlaybackIntent { Paused, Play }',
      'val isPlaying: Boolean = false',
      'val playbackIntent: PlaybackIntent = PlaybackIntent.Paused',
      'override fun onIsPlayingChanged(isPlaying: Boolean)',
      'fun requestPlay()',
      'fun requestPause()',
      'fun setActivePage(active: Boolean)',
      'fun setLifecycleStarted(started: Boolean)',
      'PlaybackIntent.Play && activePage && lifecycleStarted',
      'A `Ready` phase plus `isPlaying` distinguishes ready/paused from ready/playing.',
      'Changing the active-page or lifecycle gate never changes `playbackIntent`, so reopening either gate cannot resume content the user paused.'
    ]);
    expect(media).not.toContain('player.playWhenReady = active');
  });

  it('preserves Media3 errors until an intentional load or retry', () => {
    const media = readSkill('android-compose-ui-patterns', 'references/media3.md');
    const callbackStart = media.indexOf('override fun onPlaybackStateChanged');
    const nextCallback = media.indexOf('override fun', callbackStart + 1);

    expect(callbackStart).toBeGreaterThanOrEqual(0);
    expect(nextCallback).toBeGreaterThan(callbackStart);
    const playbackStateCallback = media.slice(callbackStart, nextCallback);
    expect(playbackStateCallback).toContain('current.phase == PlaybackPhase.Error');
    expect(playbackStateCallback).not.toContain('errorMessage = null');
    expect(media.match(/errorMessage = null/g)).toHaveLength(1);
    expectContractClauses(media, [
      'private fun beginNewLoad()',
      'fun retry()',
      'The player error callback is followed by an idle callback; keep `PlaybackPhase.Error` and its message through that sequence. Only `beginNewLoad()` clears the error for an explicit non-empty replacement or retry.'
    ]);
  });

  it('replaces Media3 queues safely for empty and indexed inputs', () => {
    const queue = markdownSection(
      readSkill('android-compose-ui-patterns', 'references/media3.md'),
      'Queue And Active Page'
    );

    expectContractClausesInOrder(queue, [
      'if (items.isEmpty()) {',
      'player.clearMediaItems()',
      'return',
      'require(startIndex in items.indices)',
      'val mediaItems = items.map { MediaItem.fromUri(it.uri) }',
      'player.setMediaItems(mediaItems, startIndex, C.TIME_UNSET)'
    ]);
    expectContractClauses(queue, [
      'An empty replacement calls `clearMediaItems()` and returns without calling indexed `setMediaItems`.',
      'For a non-empty replacement, reject an out-of-range `startIndex` before changing player or controller state.',
      'Every valid replacement resets `playbackIntent` to `Paused`, so playback of the new queue always requires a new user play request.'
    ]);
  });

  it('requires behavior-preserving Compose view refactoring', () => {
    const skill = readSkill('android-compose-view-refactor');
    for (const term of [
      'ScreenState', 'ScreenEvent', 'SavedStateHandle', 'stable keys',
      'recomposition', 'preview', 'behavior', 'visual'
    ]) {
      expect(skill).toContain(term);
    }
    expectReferenceLinksToExist('android-compose-view-refactor');
  });

  it('keeps Liquid Glass conditional and provides a tonal fallback', () => {
    const skill = readSkill('android-liquid-glass-porting');
    for (const term of [
      'glassEffect', 'GlassEffectContainer', 'explicitly requests',
      'GlassSurface', 'GlassGroup', 'GlassButton', 'TonalFallback',
      'reduced motion', 'SF Symbols'
    ]) {
      expect(skill).toContain(term);
    }
    expect(skill).toContain('return to `android-compose-ui-patterns`');
    expectReferenceLinksToExist('android-liquid-glass-porting');
  });

  it('preserves explicit Liquid Glass requests through source mapping', () => {
    const sourceMapping = readSkill(
      'android-liquid-glass-porting',
      'references/source-mapping.md'
    );
    const evidence = markdownSection(sourceMapping, 'Evidence Before Rendering');
    const intentRecord = markdownSection(sourceMapping, 'Intent Record');

    expectContractClausesInOrder(evidence, [
      'When code markers are absent but the user explicitly requests Liquid Glass, treat the request as activation evidence.',
      'Record the exact requested target boundaries and states before mapping Android wrappers.',
      'Use visual evidence to describe those requested targets, and do not return solely because visual evidence is the only available artifact.',
      'When neither code markers nor an explicit user request activates the skill, an ordinary translucent material, blur, highlight, or glass-like screenshot is not activation; return that work to `android-compose-ui-patterns`.'
    ]);
    expectContractClauses(intentRecord, [
      'explicit user request and its exact requested target boundaries and states when code markers are absent;',
      'Do not silently expand an explicit request to adjacent cards, rows, sheets, or bars.'
    ]);
  });

  it('aligns root wrapping scope with explicit-request source mapping', () => {
    const portingContract = markdownSection(
      readSkill('android-liquid-glass-porting'),
      'Porting Contract'
    );
    const sourceMapping = readSkill(
      'android-liquid-glass-porting',
      'references/source-mapping.md'
    );
    const sharedBoundary = 'code-confirmed or exact user-requested boundaries';

    expect(sourceMapping).toContain(sharedBoundary);
    expect(portingContract).toContain(sharedBoundary);
    expectContractClauses(portingContract, [
      'Wrap glass surfaces and controls only within code-confirmed or exact user-requested boundaries; never expand to adjacent surfaces.'
    ]);
  });

  it('keeps the Liquid Glass rendering tier internal to the public composables', () => {
    const renderingTiers = readSkill(
      'android-liquid-glass-porting',
      'references/rendering-tiers.md'
    );
    const contractMatch = renderingTiers.match(/```kotlin\s*\n([\s\S]*?)\n```/);

    expect(contractMatch).not.toBeNull();
    const contract = contractMatch![1]!;
    expect(contract).toContain(
      'internal enum class GlassRenderingTier { Agsl, RenderEffect, TonalFallback }'
    );
    const tierValues = contract
      .match(/enum class GlassRenderingTier\s*\{([^}]+)\}/)![1]!
      .split(',')
      .map((value) => value.trim());
    expect(tierValues).toEqual(['Agsl', 'RenderEffect', 'TonalFallback']);
    expect([...contract.matchAll(/@Composable\s*\nfun\s+(Glass\w+)\s*\(/g)].map(
      (match) => match[1]
    )).toEqual(['GlassSurface', 'GlassGroup', 'GlassButton']);
    expect(contract.slice(contract.indexOf('@Composable'))).not.toContain('GlassRenderingTier');
    expectContractClauses(renderingTiers, [
      'the three composable signatures are the complete public call-site boundary',
      '`GlassRenderingTier` stays internal because renderer capability is an implementation detail, not a product call-site decision.',
      'Tier reporting remains debug/test-private so verification can diagnose selection and fallback decisions without making renderer policy a product dependency.'
    ]);
  });

  it('enforces the exact Required Route and its eleven numbered gates', () => {
    expect(requiredRouteContractViolations(readSkill('ios-to-android-port'))).toEqual([]);
  });

  it('keeps the complete exact port manifest template and storage boundary', () => {
    const manifestReference = readSkill(
      'ios-to-android-port',
      'references/port-manifest.md'
    );

    expect(portManifestContractViolations(manifestReference)).toEqual([]);
  });

  it('documents installed and supplied-evidence cooperation with platform ownership', () => {
    const skill = readSkill('ios-to-android-port');
    const workflow = readSkill('ios-to-android-port', 'references/workflow.md');
    const cooperation = readRepositoryFile('docs/porting/build-ios-apps-cooperation.md');

    expect(codeFenceContents(markdownSection(workflow, 'Cooperative Paths'), 'text')).toEqual([
      installedCooperationPath,
      suppliedEvidenceCooperationPath
    ]);
    expect(codeFenceContents(markdownSection(cooperation, 'Installed Path'), 'text')).toEqual([
      installedCooperationPath
    ]);
    expect(
      codeFenceContents(markdownSection(cooperation, 'Supplied-Evidence Path'), 'text')
    ).toEqual([suppliedEvidenceCooperationPath]);

    expectContractClauses(skill, [
      'When Build iOS Apps is installed, hand all Xcode and Simulator capture to it.',
      'When it is unavailable, require SwiftUI source plus supplied screenshots and state notes; do not replace that fallback with direct Xcode or Simulator commands.',
      'Build iOS Apps owns iOS build, launch, Simulator navigation, and source evidence.',
      'Build Android Apps owns Compose, Gradle, ADB, emulator work, Android evidence, and Android-native substitutions.',
      'Neither plugin silently edits the other platform.'
    ]);
    expectContractClauses(workflow, [
      'Build iOS Apps owns Xcode and Simulator operations, including source build, launch, navigation, and capture.',
      'The unavailable path begins only when the user supplies screenshots and state notes for the named source states; missing interaction evidence blocks that slice.',
      'Build Android Apps owns the Compose target, Gradle, ADB, emulator lifecycle, Android evidence, and Android-native substitutions.',
      'Neither plugin silently changes files owned by the other platform; a requested cross-platform edit is handed to the owning plugin as a separate task.'
    ]);
    expectContractClauses(cooperation, [
      'The fallback requires user-supplied screenshots and state notes for the initial state and one representative interaction state.',
      'Build Android Apps does not replace the missing plugin with raw Xcode, Simulator, or test-runner capture.',
      'Neither plugin silently edits the other platform.',
      'Build Android Apps treats the iOS tree as read-only.'
    ]);
  });

  it('audits every Task 5 Android tool claim against the actual 38-tool registry', () => {
    const registryTools = registeredToolNames();

    expect(registryTools.size).toBe(38);
    expect(publicToolContractViolations(readTask5PublicFiles(), registryTools)).toEqual([]);
  });

  it('keeps Task 5 cross-skill, reference, and cooperation links live', () => {
    const skillLinks = markdownLinkTargets(readSkill('ios-to-android-port'));
    const workflowLinks = markdownLinkTargets(
      readSkill('ios-to-android-port', 'references/workflow.md')
    );
    const readmeLinks = markdownLinkTargets(readRepositoryFile('README.md'));

    expect(skillLinks).toEqual(expect.arrayContaining([
      'references/workflow.md',
      'references/port-manifest.md',
      '../android-project-scaffolding/SKILL.md',
      '../android-compose-ui-patterns/SKILL.md',
      '../android-compose-view-refactor/SKILL.md',
      '../android-liquid-glass-porting/SKILL.md',
      '../android-debugger-agent/SKILL.md'
    ]));
    expect(workflowLinks).toContain('port-manifest.md');
    expect(readmeLinks).toEqual(expect.arrayContaining([
      'docs/porting/build-ios-apps-cooperation.md',
      'skills/ios-to-android-port/SKILL.md',
      'skills/android-project-scaffolding/SKILL.md',
      'skills/android-compose-ui-patterns/SKILL.md',
      'skills/android-compose-view-refactor/SKILL.md',
      'skills/android-liquid-glass-porting/SKILL.md',
      'skills/android-debugger-agent/SKILL.md',
      'skills/android-emulator-browser/SKILL.md'
    ]));

    for (const relativePath of task5PublicPaths) {
      if (relativePath.endsWith('.md')) {
        expectLocalMarkdownLinksToExist(relativePath);
      }
    }
  });

  it('parses cache-busted plugin metadata and required discovery keywords', () => {
    const manifestText = readRepositoryFile('.codex-plugin/plugin.json');
    const manifest = JSON.parse(manifestText) as {
      version?: unknown;
      description?: unknown;
      keywords?: unknown;
    };

    expect(manifest.version).toMatch(/^0\.1\.0\+codex\.[A-Za-z0-9][A-Za-z0-9.-]*$/);
    expect(Array.isArray(manifest.keywords)).toBe(true);
    expect(manifest.keywords).toEqual(expect.arrayContaining([
      'ios-to-android',
      'swiftui',
      'liquid-glass'
    ]));
    expectContractClauses(String(manifest.description), [
      'native Jetpack Compose',
      'evidence-backed iOS-to-Android'
    ]);
    expect(pluginInterfaceContractViolations(manifestText)).toEqual([]);
    expect(prohibitedDiscoveryClaimViolations({
      '.codex-plugin/plugin.json': manifestText
    })).toEqual([]);
  });

  it('keeps README discovery, quick starts, and Phase 1/2 history in lean scope', () => {
    const readme = readRepositoryFile('README.md');
    const levelTwoHeadings = markdownHeadings(readme, 2);
    const focusedSkills = markdownSection(readme, 'Focused Skills');
    const portingQuickStart = markdownSection(readme, 'Porting Quick Start');
    const newProjectQuickStart = markdownSection(readme, 'New Project Quick Start');
    const phaseCompatibility = markdownSection(readme, 'Phase Compatibility');

    expect(levelTwoHeadings[0]).toBe('Lean Porting Core');
    expect(levelTwoHeadings).toEqual(expect.arrayContaining([
      'Focused Skills',
      'Porting Quick Start',
      'New Project Quick Start',
      'Phase Compatibility'
    ]));
    expect(markdownLinkTargets(readme)).toContain(
      'docs/porting/build-ios-apps-cooperation.md'
    );
    expectContractClauses(focusedSkills, [
      'Lean Porting Core is organized around five focused skills:',
      'Existing runtime skills remain available:',
      'Android debugger agent',
      'Android emulator browser'
    ]);
    expect(codeFenceContents(portingQuickStart, 'text')).toHaveLength(1);
    expectContractClauses(portingQuickStart, [
      'Provide the SwiftUI source root, an isolated Android destination',
      'Use Build iOS Apps for source capture when available; otherwise use my supplied screenshots and state notes.',
      'stop for review after the initial and interacted Android evidence states.'
    ]);
    expect(codeFenceContents(newProjectQuickStart, 'text')).toHaveLength(1);
    expectContractClauses(newProjectQuickStart, [
      'Provide a missing or empty destination, project name, application ID, explicit AVD, and session `outputDir`.',
      'Use Build Android Apps to scaffold a native Compose app',
      'It does not create a port manifest or require iOS evidence.'
    ]);
    expectContractClauses(phaseCompatibility, [
      'Phase 1 established the debugger core:',
      'Phase 2 added validated session defaults',
      'The earlier Phase 2 expansion plans remain historical compatibility records.'
    ]);
    expect(prohibitedDiscoveryClaimViolations({ 'README.md': readme })).toEqual([]);
  });

  it('requires two fresh evidence states and reviewed differences before advance', () => {
    const skill = readSkill('ios-to-android-port');
    const workflow = readSkill('ios-to-android-port', 'references/workflow.md');
    const route = markdownSection(skill, 'Required Route');
    const stopRules = markdownSection(skill, 'Ownership And Stop Rules');
    const advanceGate = markdownSection(workflow, 'Advance Gate');

    expectContractClausesInOrder(route, [
      'Recreate the initial state, then call `screenshot` and `dump_ui_hierarchy` to new artifact paths. The hierarchy must be fresh for this state.',
      'Exercise one representative interaction',
      'Capture a second `screenshot` and a second fresh `dump_ui_hierarchy` at new paths.',
      'Record accepted Android substitutions and all intentional differences with reasons.',
      'do not claim the next slice until the evidence and differences are reviewed.'
    ]);
    expectContractClauses(stopRules, [
      'Require build and launch success, the initial screenshot plus fresh hierarchy, the representative interaction plus second screenshot and fresh hierarchy, and reviewed intentional differences before opening another slice.'
    ]);
    expect(advanceGateContractViolations(workflow)).toEqual([]);
    expectContractClausesInOrder(advanceGate, [...advanceGateClauses]);
  });

  it('retains emulator ownership and always performs ownership-safe session cleanup', () => {
    const skill = readSkill('ios-to-android-port');
    const workflow = readSkill('ios-to-android-port', 'references/workflow.md');

    for (const contract of [skill, workflow]) {
      expectContractClausesInOrder(contract, [
        '`set_session_defaults`',
        'finally-guarded block',
        'Capture the `ensure_emulator` result',
        '`owned: true`',
        '`stop_emulator`',
        'exact AVD',
        'nested finally',
        '`clear_session_defaults`'
      ]);
      expectContractClauses(contract, [
        'Never stop a reused or otherwise unowned emulator.',
        'Clear session defaults on both success and failure, including when emulator cleanup fails.'
      ]);
    }
  });

  it('requires fresh hierarchy package proof after launch and before interaction', () => {
    const verification = readSkill(
      'android-compose-ui-patterns',
      'references/verification.md'
    );

    expect(verification).not.toContain('confirm the returned package/activity');
    expectContractClausesInOrder(verification, [
      'Run `launch_app`',
      'fresh `dump_ui_hierarchy`',
      'hierarchy package',
      '`applicationId`',
      'before foreground/evidence PASS',
      'before interaction'
    ]);
  });

  it('keeps IME padding on the relevant container instead of the text field', () => {
    const layout = readSkill(
      'android-compose-ui-patterns',
      'references/layout-input-motion.md'
    );
    const formSection = markdownSection(layout, 'Forms, Focus, IME, And Sheets');
    const example = codeFenceContents(formSection, 'kotlin')[0]!;

    expect(example).toContain('Column(');
    expect(example).toMatch(/Column\([\s\S]*modifier = modifier[\s\S]*\.imePadding\(\)/);
    expect(example).not.toMatch(/OutlinedTextField\([\s\S]*modifier = modifier[\s\S]*\.imePadding\(\)/);
  });

  it('rejects a removed Required Route gate even when its token remains elsewhere', () => {
    const mutated = readSkill('ios-to-android-port').replace(
      '-> outputDir port manifest\n',
      ''
    );

    expect(requiredRouteContractViolations(mutated)).toContain(
      'Required Route text fence must match the approved sequence.'
    );
  });

  it('rejects reordered Required Route gates', () => {
    const mutated = readSkill('ios-to-android-port').replace(
      '-> Compose/refactor/conditional-glass implementation\n-> build/install/launch\n',
      '-> build/install/launch\n-> Compose/refactor/conditional-glass implementation\n'
    );

    expect(requiredRouteContractViolations(mutated)).toContain(
      'Required Route text fence must match the approved sequence.'
    );
  });

  it('rejects removed or changed manifest fields', () => {
    const manifestReference = readSkill(
      'ios-to-android-port',
      'references/port-manifest.md'
    );
    const mutations = [
      manifestReference.replace('      motion: []\n', ''),
      manifestReference.replace('  fontScale: 1.0\n', '  fontScale: 1.25\n')
    ];

    for (const mutated of mutations) {
      expect(portManifestContractViolations(mutated)).toContain(
        'Port manifest YAML fence must match the complete approved template.'
      );
    }
  });

  for (const deferredTool of deferredAndroidTools) {
    it(`rejects affirmative deferred command ${deferredTool}`, () => {
      const files = readTask5PublicFiles();
      files['README.md'] += `\nUse \`${deferredTool}\` for this port.\n`;

      expect(publicToolContractViolations(files, registeredToolNames())).toContain(
        `Deferred tool claim in README.md: ${deferredTool}`
      );
    });
  }

  it('ignores harmless backticks and explicit tool negations', () => {
    const files = readTask5PublicFiles();
    files['README.md'] += [
      'The verification state remains `pending`.',
      'Do not use `snapshot_ui` for this workflow.',
      'Build Android Apps does not support `snapshot_ui`.',
      '`snapshot_ui` is unavailable.',
      'snapshot_ui remains unsupported.',
      '`snapshot_ui` remains deferred.'
    ].join('\n');

    expect(publicToolContractViolations(files, registeredToolNames())).toEqual([]);
  });

  it('distinguishes negated and affirmative broad discovery claims', () => {
    expect(prohibitedDiscoveryClaimViolations({
      'README.md': 'Build Android Apps does not promise full product parity.'
    })).toEqual([]);
    expect(prohibitedDiscoveryClaimViolations({
      'README.md': 'Build Android Apps promises full product parity.'
    })).toContain('Prohibited discovery claim in README.md: full product parity');
  });

  it('rejects an unbackticked imperative fake tool claim', () => {
    const files = readTask5PublicFiles();
    const workflowPath = 'skills/ios-to-android-port/references/workflow.md';
    files[workflowPath] += '\nCall compare_images before evidence review.\n';

    expect(publicToolContractViolations(files, registeredToolNames())).toContain(
      `Unregistered Android tool claim in ${workflowPath}: compare_images`
    );
  });

  it('rejects deletion of either complete Advance Gate evidence bullet', () => {
    const workflow = readSkill('ios-to-android-port', 'references/workflow.md');
    for (const clause of [
      'the app-owned/platform-owned split;',
      'the implementation files and interaction used; and'
    ]) {
      const mutated = workflow.replace(`- ${clause}\n`, '');
      expect(advanceGateContractViolations(mutated)).toContain(clause);
    }
  });

  it('rejects generic plugin interface discovery fields', () => {
    const manifest = readRepositoryFile('.codex-plugin/plugin.json');
    for (const [field, currentValue, genericValue] of [
      ['shortDescription', 'evidence-backed iOS-to-Android porting', 'native Android workflows'],
      ['longDescription', 'port reviewed SwiftUI slices', 'port reviewed screens'],
      ['defaultPrompt', 'port one evidence-backed SwiftUI vertical slice to Android', 'port one mobile screen']
    ] as const) {
      expect(
        pluginInterfaceContractViolations(manifest.replace(currentValue, genericValue)),
        `Expected generic ${field} to be rejected`
      ).not.toEqual([]);
    }
  });

  it('rejects non-imperative affirmative deferred capability wording', () => {
    for (const sentence of [
      'Build Android Apps supports `snapshot_ui`.',
      'Build Android Apps supports snapshot_ui.'
    ]) {
      const files = readTask5PublicFiles();
      files['README.md'] += `\n${sentence}\n`;
      expect(publicToolContractViolations(files, registeredToolNames())).toContain(
        'Deferred tool claim in README.md: snapshot_ui'
      );
    }
  });

  it('rejects affirmative broad discovery wording without a verb whitelist', () => {
    expect(prohibitedDiscoveryClaimViolations({
      'README.md': 'Build Android Apps guarantees full product parity.'
    })).toContain('Prohibited discovery claim in README.md: full product parity');
  });
});
