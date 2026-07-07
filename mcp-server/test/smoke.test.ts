import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer, isCliEntrypoint } from '../src/index.js';

describe('MCP server bootstrap', () => {
  it('creates the androidbuildmcp server', () => {
    const server = createServer();
    expect(server).toBeDefined();
  });

  it('detects CLI entrypoint from file URLs and local paths', () => {
    const entrypointPath = resolve('dist/index.js');
    const metaUrl = pathToFileURL(entrypointPath).href;

    expect(isCliEntrypoint(metaUrl, entrypointPath)).toBe(true);
  });

  it('does not detect different paths as CLI entrypoints', () => {
    const entrypointPath = resolve('dist/index.js');
    const differentPath = resolve('dist/other.js');
    const metaUrl = pathToFileURL(entrypointPath).href;

    expect(isCliEntrypoint(metaUrl, differentPath)).toBe(false);
  });

  it('detects win32 CLI entrypoints when path casing differs', () => {
    const entrypointPath = resolve('dist/index.js');
    const metaUrl = pathToFileURL(entrypointPath.toUpperCase()).href;

    expect(isCliEntrypoint(metaUrl, entrypointPath.toLowerCase(), 'win32')).toBe(true);
  });
});
