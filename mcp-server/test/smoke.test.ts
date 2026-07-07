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
    const differentPath = resolve('dist/other.js');
    const metaUrl = pathToFileURL(entrypointPath).href;

    expect(isCliEntrypoint(metaUrl, entrypointPath)).toBe(true);
    expect(isCliEntrypoint(metaUrl, differentPath)).toBe(false);
  });
});
