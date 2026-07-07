#!/usr/bin/env node
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

export function createServer(): McpServer {
  return new McpServer({
    name: 'androidbuildmcp',
    version: '0.1.0'
  });
}

export async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export function isCliEntrypoint(metaUrl = import.meta.url, argv1 = process.argv[1]): boolean {
  if (!argv1) {
    return false;
  }

  return resolve(fileURLToPath(metaUrl)) === resolve(argv1);
}

if (isCliEntrypoint()) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
