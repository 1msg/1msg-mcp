#!/usr/bin/env node

import { wantsHelp, writeUsage } from './cli-entry';
import { loadMcpConfig } from './config';
import { startMcpServer } from './server';

const PACKAGE_NAME = '@1msg/mcp';
const VERSION = '2.1.0';

/** Print stdio usage, including the optional platform API key. */
function printUsage(): void {
  writeUsage([
    `${PACKAGE_NAME} v${VERSION}`,
    '',
    'MCP server for the 1msg API (stdio transport).',
    '',
    'Usage:',
    `  ${PACKAGE_NAME} [--help]`,
    '',
    'Environment variables (required):',
    '  ONE_MSG_BASE_URL       API root: https://api.1msg.io or https://sandbox.1msg.io',
    '  ONE_MSG_TOKEN          Channel API token',
    '  ONE_MSG_INSTANCE_ID    Channel instance id',
    '',
    'Platform API (Inbox and Campaigns, optional):',
    '  ONE_MSG_PLATFORM_KEY   Platform API key',
    '  ONE_MSG_PLATFORM_URL   Platform origin (default https://api.1msg.io)',
    '',
    'The server exposes the public WhatsApp tools and the platform tools',
    'and delegates HTTP calls to the @1msg/sdk package.',
  ]);
}

/** Start the stdio server unless the caller asked for usage. */
async function main(argv: string[]): Promise<number> {
  if (wantsHelp(argv)) {
    printUsage();
    return 0;
  }

  try {
    const config = loadMcpConfig();
    await startMcpServer(config);
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    return 1;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    if (code !== 0) {
      process.exitCode = code;
    }
  })
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
