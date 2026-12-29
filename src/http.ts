#!/usr/bin/env node
import type { McpServer as McpServerType } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { Request, Response } from 'express';

import { Client } from '@1msg/sdk';
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createHash, randomUUID } from 'node:crypto';

import { McpAuthError, resolveRequestConfig } from './auth';
import { wantsHelp, writeUsage } from './cli-entry';
import { normalizeBaseUrl, toClientConfig } from './config';
import { hashIdentifier, logRequest } from './logging';
import { platformClientFromHeaders } from './platform-tools';
import { RateLimiter, rateLimitKeyFromToken } from './rate-limit';
import { createMcpServer } from './server';

const PACKAGE_NAME = '@1msg/mcp';
const VERSION = '2.0.4';

interface SessionEntry {
  transport: StreamableHTTPServerTransport;
  server: McpServerType;
  instanceIdHash: string;
  tokenHash: string;
}

export interface HttpServerOptions {
  baseUrl: string;
  port: number;
  host: string;
  rateLimitRpm: number;
  allowedHosts?: string[];
}

interface McpRequestState {
  options: HttpServerOptions;
  sessions: Map<string, SessionEntry>;
  limiter: RateLimiter;
  requestId: string;
  started: number;
}

/** Parse a positive integer environment setting, otherwise keep the documented fallback. */
function readEnvInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Validate HTTP bootstrap settings and normalize the fixed upstream base URL; omit unspecified host restrictions. */
function loadHttpOptionsFromEnv(): HttpServerOptions {
  const baseUrl =
    process.env.ONE_MSG_BASE_URL?.trim() ||
    process.env.CHAT_API_BASE_URL?.trim() ||
    process.env.CHAT_API_ROOT_URL?.trim() ||
    process.env.CHAT_API_URL?.trim();
  if (!baseUrl) {
    throw new Error('ONE_MSG_BASE_URL is required for HTTP mode (fixed upstream API root).');
  }

  const allowedHosts = process.env.MCP_ALLOWED_HOSTS?.split(',')
    .map((h) => h.trim())
    .filter(Boolean);

  return {
    baseUrl: normalizeBaseUrl(baseUrl),
    port: readEnvInt('MCP_HTTP_PORT', 3100),
    host: process.env.MCP_HTTP_HOST?.trim() || '0.0.0.0',
    rateLimitRpm: readEnvInt('MCP_RATE_LIMIT_RPM', 60),
    ...(allowedHosts?.length ? { allowedHosts } : {}),
  };
}

/** Send a JSON body only when the response has not already started. */
function sendJson(res: Response, status: number, body: unknown): void {
  if (res.headersSent) {
    return;
  }
  res.status(status).json(body);
}

/** Build the JSON-RPC error envelope used by the HTTP MCP host. */
function mcpError(code: number, message: string): unknown {
  return {
    jsonrpc: '2.0',
    error: { code, message },
    id: null,
  };
}

/** Record one completed MCP request with the fields shared by initialize, failover and session reuse. */
function logMcp(
  state: McpRequestState,
  req: Request,
  res: Response,
  extra: Record<string, unknown>,
): void {
  logRequest({
    requestId: state.requestId,
    method: req.method,
    path: req.path,
    status: res.statusCode,
    latencyMs: Date.now() - state.started,
    ...extra,
  });
}

/** Resolve channel credentials or write the matching auth error and stop the request. */
function readCredentials(
  state: McpRequestState,
  req: Request,
  res: Response,
): ReturnType<typeof resolveRequestConfig> | undefined {
  try {
    return resolveRequestConfig({ baseUrl: state.options.baseUrl }, req.headers);
  } catch (error) {
    if (error instanceof McpAuthError) {
      logMcp(state, req, res, { status: error.statusCode, error: error.message });
      sendJson(res, error.statusCode, mcpError(-32001, error.message));
      return undefined;
    }
    throw error;
  }
}

/** Enforce the per-token rate limit and publish the remaining budget on the response. */
function allowRequest(
  state: McpRequestState,
  req: Request,
  res: Response,
  credentials: ReturnType<typeof resolveRequestConfig>,
): string | undefined {
  const tokenKey = rateLimitKeyFromToken(credentials.token);
  const limitResult = state.limiter.check(tokenKey);
  res.setHeader('X-RateLimit-Limit', String(limitResult.limit));
  res.setHeader('X-RateLimit-Remaining', String(limitResult.remaining));
  if (limitResult.allowed) return tokenKey;
  res.setHeader('Retry-After', String(limitResult.retryAfterSec));
  logMcp(state, req, res, {
    status: 429,
    instanceIdHash: hashIdentifier(credentials.instanceId),
    error: 'rate_limited',
  });
  sendJson(
    res,
    429,
    mcpError(-32029, `Rate limit exceeded. Retry after ${limitResult.retryAfterSec}s.`),
  );
  return undefined;
}

/** Open a new Streamable HTTP session for an initialize request and register it after the SDK assigns an id. */
async function initializeSession(
  state: McpRequestState,
  req: Request,
  res: Response,
  credentials: ReturnType<typeof resolveRequestConfig>,
  tokenKey: string,
): Promise<void> {
  const client = new Client(toClientConfig(credentials));
  const server = createMcpServer(client, platformClientFromHeaders(req));
  const transport = new StreamableHTTPServerTransport({
    /** Assign a fresh session id for each initialized MCP connection. */
    sessionIdGenerator: () => randomUUID(),
    /** Remember the session so later requests can reuse the same transport. */
    onsessioninitialized: (sessionId: string) => {
      state.sessions.set(sessionId, {
        transport,
        server,
        instanceIdHash: hashIdentifier(credentials.instanceId),
        tokenHash: tokenKey,
      });
    },
  });

  /** Drop the closed session so a later request cannot reuse a dead transport. */
  transport.onclose = () => {
    /** Drop the closed session so a later request cannot reuse a dead transport. */
    const sid = transport.sessionId;
    if (sid) {
      state.sessions.delete(sid);
    }
  };

  // The SDK implementation permits undefined callbacks while its Transport
  // interface marks them optional. Both refer to the same runtime contract.
  await server.connect(transport as Transport);
  await transport.handleRequest(req, res, req.body);
  logMcp(state, req, res, {
    instanceIdHash: hashIdentifier(credentials.instanceId),
    event: 'mcp_initialize',
  });
}

/** Recreate a stateless transport when the session lives on another load-balanced process. */
async function failoverSession(
  state: McpRequestState,
  req: Request,
  res: Response,
  credentials: ReturnType<typeof resolveRequestConfig>,
): Promise<void> {
  const client = new Client(toClientConfig(credentials));
  const server = createMcpServer(client, platformClientFromHeaders(req));
  const transport = new StreamableHTTPServerTransport({});
  // The SDK implementation permits undefined callbacks while its Transport
  // interface marks them optional. Both refer to the same runtime contract.
  await server.connect(transport as Transport);
  /** Close the one-shot failover transport after the response finishes. */
  const closeFailover = () => {
    void transport.close();
  };
  res.on('finish', closeFailover);
  res.on('close', closeFailover);
  await transport.handleRequest(req, res, req.body);
  logMcp(state, req, res, {
    instanceIdHash: hashIdentifier(credentials.instanceId),
    event: 'mcp_session_failover',
  });
}

/** Authenticate the request, resolve or recreate its session, enforce the rate limit and delegate to the MCP transport. */
async function handleMcp(state: McpRequestState, req: Request, res: Response): Promise<void> {
  const sessionHeader = req.header('mcp-session-id')?.trim();
  try {
    const credentials = readCredentials(state, req, res);
    if (!credentials) return;
    const tokenKey = allowRequest(state, req, res, credentials);
    if (!tokenKey) return;

    const entry = sessionHeader ? state.sessions.get(sessionHeader) : undefined;
    if (entry) {
      if (entry.tokenHash !== tokenKey) {
        sendJson(
          res,
          403,
          mcpError(-32003, 'Session credentials do not match Authorization header.'),
        );
        return;
      }
      await entry.transport.handleRequest(req, res, req.body);
      logMcp(state, req, res, { instanceIdHash: entry.instanceIdHash });
      return;
    }
    if (req.method === 'POST' && isInitializeRequest(req.body)) {
      await initializeSession(state, req, res, credentials, tokenKey);
      return;
    }
    if (!sessionHeader) {
      sendJson(
        res,
        400,
        mcpError(-32000, 'Missing mcp-session-id. Send an initialize request first.'),
      );
      return;
    }
    // DNS RR across 3 prod LBs: session lives in one process. Recreate a
    // stateless transport so tools/call still works on a different LB.
    await failoverSession(state, req, res, credentials);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logMcp(state, req, res, { status: 500, error: message });
    sendJson(res, 500, mcpError(-32603, 'Internal server error'));
  }
}

/** Create Express app hosting Streamable HTTP MCP at /mcp. */
export function createHttpApp(options: HttpServerOptions): import('express').Express {
  const state: McpRequestState = {
    options,
    sessions: new Map<string, SessionEntry>(),
    limiter: new RateLimiter({
      limit: options.rateLimitRpm,
      windowMs: 60_000,
    }),
    requestId: '',
    started: 0,
  };

  const app = createMcpExpressApp({
    host: options.host,
    ...(options.allowedHosts === undefined ? {} : { allowedHosts: options.allowedHosts }),
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({
      ok: true,
      service: PACKAGE_NAME,
      version: VERSION,
      transport: 'streamable-http',
    });
  });

  app.get('/readyz', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  /** Bind one request id before the shared MCP handler runs. */
  const dispatch = (req: Request, res: Response): void => {
    void handleMcp({ ...state, requestId: randomUUID(), started: Date.now() }, req, res);
  };
  app.post('/mcp', dispatch);
  app.get('/mcp', dispatch);
  app.delete('/mcp', dispatch);

  return app;
}

/** Start Cloud MCP HTTP server (blocks until listen). */
export async function startHttpServer(
  options: HttpServerOptions = loadHttpOptionsFromEnv(),
): Promise<import('http').Server> {
  const app = createHttpApp(options);
  return await new Promise((resolve, reject) => {
    const server = app.listen(options.port, options.host, (error?: Error) => {
      if (error) {
        reject(error);
        return;
      }
      logRequest({
        requestId: createHash('sha256').update(String(options.port)).digest('hex').slice(0, 8),
        event: 'http_listen',
        path: '/mcp',
        status: 200,
        port: options.port,
        host: options.host,
        baseUrlHost: (() => {
          try {
            return new URL(options.baseUrl).host;
          } catch {
            return 'invalid';
          }
        })(),
      });
      resolve(server);
    });
  });
}

/** Print the HTTP host usage page. */
function printUsage(): void {
  writeUsage([
    `${PACKAGE_NAME} HTTP host v${VERSION}`,
    '',
    'Streamable HTTP MCP server for the 1MSG API (Cloud).',
    '',
    'Usage:',
    '  node dist/http.js [--help]',
    '',
    'Environment:',
    '  ONE_MSG_BASE_URL     Default upstream API root (required)',
    '                        Live: https://api.1msg.io  Test: https://sandbox.1msg.io',
    '  MCP_HTTP_PORT         Listen port (default 3100)',
    '  MCP_HTTP_HOST         Bind address (default 0.0.0.0)',
    '  MCP_RATE_LIMIT_RPM    Per-token requests/minute (default 60)',
    '  MCP_ALLOWED_HOSTS     Comma-separated Host allowlist (optional)',
    '',
    'Client headers (per request):',
    '  Authorization: Bearer <channel-token>',
    '  X-Instance-Id: <instance-id>',
    '  X-1msg-Base-Url: https://api.1msg.io | https://sandbox.1msg.io (optional)',
  ]);
}

/** Start the HTTP host unless the caller asked for usage. */
async function main(argv: string[]): Promise<number> {
  if (wantsHelp(argv)) {
    printUsage();
    return 0;
  }

  await startHttpServer();
  return 0;
}

if (require.main === module) {
  /** Report bootstrap failure and return a failing process status to the supervising runtime. */
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
