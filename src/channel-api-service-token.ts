import { Configuration } from '@1msg/sdk';

/** Frozen dec-012 header. Hosted MCP reads the contour token from process env only. */
const CHANNEL_API_SERVICE_TOKEN_HEADER = 'X-1MSG-Service-Token';

const CHANNEL_API_GROUPS = [
  'messaging',
  'users',
  'flows',
  'groups',
  'profile',
  'templates',
  'channel',
  'catalog',
  'webhooks',
  'calling',
] as const;

type ConfigurableApi = {
  configuration?: unknown;
};

type ConfigurationHolder = {
  configuration: {
    headers?: Record<string, string>;
  };
};

/** Return the contour service token when CHANNEL_API_SERVICE_TOKEN is set. Never log the value. */
function channelApiServiceToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env.CHANNEL_API_SERVICE_TOKEN?.trim();
  return value ? value : undefined;
}

/** Headers for SDK Configuration and polyfill fetch. Empty env yields no contour header. */
export function channelApiServiceHeaders(
  env: NodeJS.ProcessEnv = process.env,
): Record<string, string> | undefined {
  const token = channelApiServiceToken(env);
  if (!token) return undefined;
  return { [CHANNEL_API_SERVICE_TOKEN_HEADER]: token };
}

/** Read a generated OpenAPI Configuration from a Client API group when the published SDK exposes it. */
function configurationOf(api: unknown): Configuration | undefined {
  if (!api || typeof api !== 'object') return undefined;
  const configuration = (api as ConfigurableApi).configuration;
  return configuration instanceof Configuration ? configuration : undefined;
}

/**
 * Merge contour headers onto a generated Configuration.
 * Published @1msg/sdk 2.0.4 keeps the parameter bag private, so this writes the
 * same `headers` field that Configuration.headers already reads on every request.
 */
function mergeConfigurationHeaders(
  configuration: Configuration,
  headers: Record<string, string>,
): void {
  const holder = configuration as unknown as ConfigurationHolder;
  holder.configuration.headers = {
    ...(holder.configuration.headers ?? {}),
    ...headers,
  };
}

/**
 * Attach X-1MSG-Service-Token to every channel API group on a hosted Client.
 * Public SDK callers never enter this path. Empty CHANNEL_API_SERVICE_TOKEN is a no-op.
 * Mock clients without generated Configuration are left unchanged.
 */
export function attachChannelApiServiceToken(client: object): void {
  const headers = channelApiServiceHeaders();
  if (!headers) return;

  const seen = new Set<Configuration>();
  for (const group of CHANNEL_API_GROUPS) {
    const configuration = configurationOf((client as Record<string, unknown>)[group]);
    if (!configuration || seen.has(configuration)) continue;
    seen.add(configuration);
    mergeConfigurationHeaders(configuration, headers);
  }
}
