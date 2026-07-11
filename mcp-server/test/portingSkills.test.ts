import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SCAFFOLD_VERSIONS } from '../src/project/scaffold.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function skillPath(name: string, relativePath = 'SKILL.md'): string {
  return resolve(repositoryRoot, 'skills', name, relativePath);
}

function readSkill(name: string, relativePath = 'SKILL.md'): string {
  return readFileSync(skillPath(name, relativePath), 'utf8');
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

function textFenceLines(markdown: string): string[] {
  const match = markdown.match(/```text\s*\n([\s\S]*?)\n```/);
  if (!match) {
    throw new Error('Expected a text code fence');
  }
  return match[1]!.trim().split(/\r?\n/);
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

  it('routes one evidence-backed iOS-to-Android vertical slice', () => {
    const skill = readSkill('ios-to-android-port');
    for (const term of [
      'Build iOS Apps', 'supplied screenshots', 'outputDir', 'vertical slice',
      'android-project-scaffolding', 'android-compose-ui-patterns',
      'android-compose-view-refactor', 'android-liquid-glass-porting',
      'android_doctor', 'scaffold_compose_app', 'ensure_emulator',
      'assemble_debug', 'find_apk', 'install_apk', 'launch_app',
      'screenshot', 'dump_ui_hierarchy', 'swipe', 'intentional differences'
    ]) {
      expect(skill).toContain(term);
    }
    expectReferenceLinksToExist('ios-to-android-port');
  });

  it('advertises lean porting without claiming deferred tools', () => {
    const manifest = readFileSync(resolve(repositoryRoot, '.codex-plugin/plugin.json'), 'utf8');
    const readme = readFileSync(resolve(repositoryRoot, 'README.md'), 'utf8');
    expect(manifest).toContain('iOS-to-Android');
    expect(readme).toContain('Lean Porting Core');
    for (const deferred of [
      'compare_screenshots', 'record_screen', 'build_install_launch',
      'run_android_tests'
    ]) {
      expect(readme).not.toContain(`\`${deferred}\``);
    }
  });
});
