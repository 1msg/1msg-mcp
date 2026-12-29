import { Client, type PlatformClient } from '@1msg/sdk';
// CJS runtime requires explicit .js subpath exports from the MCP SDK package.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import type { McpServerConfig } from './config';

import { attachChannelApiServiceToken } from './channel-api-service-token';
import { toClientConfig } from './config';
import { invokeGeneratedTool } from './handlers.generated';
import { jsonSchemaToZod } from './json-schema-to-zod';
import { platformClientFromEnv, registerPlatformTools } from './platform-tools';
import { polyfillChannelSettings } from './polyfill-channel-settings';
import { GENERATED_MCP_TOOL_COUNT, GENERATED_MCP_TOOLS } from './tools.generated';

const SERVER_NAME = '@1msg/mcp';
const SERVER_VERSION = '2.0.4';

function serializeToolResult(result: unknown): string {
  if (typeof result === 'string') {
    return result;
  }
  // JSON.stringify(undefined) is undefined (not a string). Cursor then
  // rejects tools/call because MCP content[].text must be a string.
  // Published @1msg/sdk createUploadMedia is void and used to hit this.
  if (result === undefined) {
    return JSON.stringify({
      error:
        'API returned no JSON body. Hosted MCP polyfills create_upload_media; use url or body.',
    });
  }
  return JSON.stringify(result, null, 2);
}

function formatToolError(error: unknown): string {
  if (error && typeof error === 'object') {
    const maybe = error as {
      message?: string;
      response?: { status?: number; statusText?: string };
      status?: number;
      statusText?: string;
      body?: unknown;
    };
    const status = maybe.response?.status ?? maybe.status;
    const statusText = maybe.response?.statusText ?? maybe.statusText;
    if (typeof status === 'number') {
      const body =
        maybe.body !== undefined
          ? ` body=${typeof maybe.body === 'string' ? maybe.body : JSON.stringify(maybe.body)}`
          : '';
      return `Chat API HTTP ${status}${statusText ? ` ${statusText}` : ''}${body}`;
    }
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/** Create MCP server with all generated Chat API tools. */
export function createMcpServer(client: Client, platform?: PlatformClient | undefined): McpServer {
  attachChannelApiServiceToken(client);
  polyfillChannelSettings(client);
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  if (GENERATED_MCP_TOOLS.length !== GENERATED_MCP_TOOL_COUNT) {
    throw new Error('Generated MCP tool inventory is inconsistent');
  }

  for (const tool of GENERATED_MCP_TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: jsonSchemaToZod(tool.inputSchema),
      },
      async (args) => {
        try {
          const result = await invokeGeneratedTool(
            client,
            tool.name,
            args as Record<string, unknown>,
          );
          return {
            content: [
              {
                type: 'text',
                text: serializeToolResult(result),
              },
            ],
          };
        } catch (error) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: formatToolError(error),
              },
            ],
          };
        }
      },
    );
  }

  registerPlatformTools(server, platform);
  return server;
}

/** Start MCP stdio server using SDK client derived from env config. */
export async function startMcpServer(config: McpServerConfig): Promise<McpServer> {
  const client = new Client(toClientConfig(config));
  const server = createMcpServer(client, platformClientFromEnv());
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
