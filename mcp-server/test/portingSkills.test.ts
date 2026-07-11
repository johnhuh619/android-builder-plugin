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
});
