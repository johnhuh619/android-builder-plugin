import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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

describe('lean porting skills', () => {
  it('routes new and existing Android projects without unsafe overwrite', () => {
    const skill = readSkill('android-project-scaffolding');
    expect(skill).toContain('name: android-project-scaffolding');
    expect(skill).toContain('android_doctor');
    expect(skill).toContain('detect_project');
    expect(skill).toContain('scaffold_compose_app');
    expect(skill).toContain('set_session_defaults');
    expect(skill).toContain('non-empty');
    expect(skill).toContain('local.properties');
    expectReferenceLinksToExist('android-project-scaffolding');
  });
});
