import { describe, expect, it } from 'vitest';
import { createServer } from '../src/index.js';

describe('MCP server bootstrap', () => {
  it('creates the androidbuildmcp server', () => {
    const server = createServer();
    expect(server).toBeDefined();
  });
});
