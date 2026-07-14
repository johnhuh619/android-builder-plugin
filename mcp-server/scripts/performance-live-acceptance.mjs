#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const usage = 'Usage: PERFORMANCE_PROJECT=/absolute/project PERFORMANCE_DEVICE_ID=physical-id PERFORMANCE_OUTPUT_DIR=/absolute/external-output npm run performance:live';

if (process.argv.includes('--help')) {
  console.log(`${usage}\nRefuses emulators and never creates or updates a performance baseline.`);
  process.exit(0);
}

const project = requireAbsolute('PERFORMANCE_PROJECT');
const output = requireAbsolute('PERFORMANCE_OUTPUT_DIR');
const deviceId = requireValue('PERFORMANCE_DEVICE_ID');
if (deviceId.startsWith('emulator-')) fail('PERFORMANCE_DEVICE_ID must be a physical device; emulator IDs are fixture-only.');
if (insideOrSame(project, output)) fail('PERFORMANCE_OUTPUT_DIR must be outside PERFORMANCE_PROJECT.');
if (!existsSync(project) || existsSync(output)) fail('Project must exist and output directory must not already exist.');
const devices = execFileSync(process.env.ADB ?? 'adb', ['devices'], { encoding: 'utf8' });
if (!new RegExp(`^${escapeRegExp(deviceId)}\\s+device$`, 'm').test(devices)) fail(`Selected physical device is not ready: ${deviceId}`);

console.log(JSON.stringify({
  status: 'live_prerequisites_verified',
  project,
  deviceId,
  output,
  nextActions: [
    'Invoke run_performance_session with these same explicit values.',
    'Verify Macrobenchmark, Baseline Profile, trace, manifest, and summary evidence before making a claim.',
    'Use update_performance_baseline only as a separate reviewed first-baseline action.'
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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fail(message) {
  console.error(message);
  process.exit(2);
}
