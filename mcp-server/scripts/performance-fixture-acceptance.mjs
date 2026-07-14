#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const usage = 'Usage: PERFORMANCE_PROJECT=/absolute/project PERFORMANCE_AVD_NAME=name PERFORMANCE_OUTPUT_DIR=/absolute/external-output npm run performance:fixture';

if (process.argv.includes('--help')) {
  console.log(`${usage}\nFixture-only: never treats an AVD as a quantitative pass/regression result.`);
  process.exit(0);
}

const project = requireAbsolute('PERFORMANCE_PROJECT');
const output = requireAbsolute('PERFORMANCE_OUTPUT_DIR');
const avd = requireValue('PERFORMANCE_AVD_NAME');
if (insideOrSame(project, output)) fail('PERFORMANCE_OUTPUT_DIR must be outside PERFORMANCE_PROJECT.');
if (!existsSync(project) || existsSync(output)) fail('Project must exist and output directory must not already exist.');

const available = execFileSync(process.env.ANDROID_EMULATOR ?? 'emulator', ['-list-avds'], { encoding: 'utf8' })
  .split(/\r?\n/).filter(Boolean);
if (!available.includes(avd)) fail(`Requested AVD is not installed: ${avd}`);

console.log(JSON.stringify({
  status: 'fixture_prerequisites_verified',
  classification: 'fixture-only',
  project,
  avd,
  output,
  nextActions: [
    'Start the explicitly named managed AVD through the existing emulator workflow.',
    'Manually apply the reviewed setup preview if existing Gradle files need patches.',
    'Run the fixture build/lint route; do not report an AVD performance comparison.'
  ]
}, null, 2));

function requireValue(name) {
  const value = process.env[name];
  if (!value || value.trim() !== value || value.length === 0) fail(`Missing ${name}. ${usage}`);
  return value;
}

function requireAbsolute(name) {
  const value = requireValue(name);
  if (!isAbsolute(value)) fail(`${name} must be absolute. ${usage}`);
  return resolve(value);
}

function insideOrSame(root, path) {
  const value = relative(root, path);
  return value === '' || (!value.startsWith(`..${sep}`) && value !== '..');
}

function fail(message) {
  console.error(message);
  process.exit(2);
}
