import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createServer } from '../src/index.js';
import { SCAFFOLD_VERSIONS } from '../src/project/scaffold.js';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const skillsRoot = resolve(repositoryRoot, 'skills');

const coreSkills = [
  'android-compose-ui-patterns',
  'android-debugger-agent',
  'android-emulator-browser',
  'android-project-scaffolding',
  'ios-to-android-port'
];

function markdownFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(path);
    return entry.name.endsWith('.md') ? [path] : [];
  });
}

const publicMarkdown = [
  ...markdownFiles(skillsRoot),
  ...markdownFiles(resolve(repositoryRoot, 'docs')),
  resolve(repositoryRoot, 'README.md')
];

function registeredToolNames(): Set<string> {
  const server = createServer() as unknown as { _registeredTools: Record<string, unknown> };
  return new Set(Object.keys(server._registeredTools));
}

describe('plugin skills', () => {
  it('ships exactly the core skills with matching frontmatter', () => {
    const shipped = readdirSync(skillsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    expect(shipped).toEqual(coreSkills);

    for (const name of coreSkills) {
      const skill = readFileSync(resolve(skillsRoot, name, 'SKILL.md'), 'utf8');
      const frontmatter = skill.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? '';
      expect(frontmatter).toContain(`name: ${name}`);
      expect(frontmatter).toMatch(/description: \S+/);
    }
  });

  it('keeps every local Markdown link resolvable', () => {
    const missing: string[] = [];
    for (const file of publicMarkdown) {
      const content = readFileSync(file, 'utf8');
      for (const match of content.matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1]!.split('#')[0]!;
        if (!target || /^[a-z]+:/i.test(target)) continue;
        if (!existsSync(resolve(dirname(file), target))) {
          missing.push(`${file.slice(repositoryRoot.length + 1)} -> ${target}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('names only MCP tools that the server registers', () => {
    const registered = registeredToolNames();
    const unknown: string[] = [];
    for (const file of publicMarkdown) {
      if (file.endsWith('lean-porting-acceptance.md')) continue;
      const content = readFileSync(file, 'utf8');
      for (const match of content.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) {
        if (!registered.has(match[1]!)) {
          unknown.push(`${file.slice(repositoryRoot.length + 1)}: ${match[1]}`);
        }
      }
    }
    expect(unknown).toEqual([]);
  });

  it('documents the same locked scaffold versions that the scaffolder uses', () => {
    const contract = readFileSync(
      resolve(skillsRoot, 'android-project-scaffolding/references/template-contract.md'),
      'utf8'
    );
    for (const line of [
      `Gradle ${SCAFFOLD_VERSIONS.gradle}`,
      `Android Gradle Plugin ${SCAFFOLD_VERSIONS.agp}`,
      `Kotlin ${SCAFFOLD_VERSIONS.kotlin}`,
      `Compose BOM ${SCAFFOLD_VERSIONS.composeBom}`,
      `compileSdk ${SCAFFOLD_VERSIONS.compileSdk}`,
      `targetSdk ${SCAFFOLD_VERSIONS.targetSdk}`,
      `minSdk ${SCAFFOLD_VERSIONS.minSdk}`,
      `JDK ${SCAFFOLD_VERSIONS.jdk}`
    ]) {
      expect(contract).toContain(line);
    }
  });
});
