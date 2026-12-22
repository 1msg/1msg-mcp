import { Client, ClientConfig } from '@1msg/sdk';

import {
  attachChannelApiServiceToken,
  channelApiServiceHeaders,
} from '../channel-api-service-token';
import { toClientConfig } from '../config';

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response;
}

function headerRecord(init: RequestInit | undefined): Record<string, string> {
  const headers = init?.headers;
  if (!headers) return {};
  if (headers instanceof Headers) {
    return Object.fromEntries(headers.entries());
  }
  if (Array.isArray(headers)) {
    return Object.fromEntries(headers);
  }
  return { ...(headers as Record<string, string>) };
}

function contourHeader(init: RequestInit | undefined): string | undefined {
  const headers = headerRecord(init);
  return headers['X-1MSG-Service-Token'] ?? headers['x-1msg-service-token'];
}

describe('channel API service token', () => {
  const credentials = {
    baseUrl: 'https://api.stage.1msg.io',
    instanceId: 'ODI371267300',
    token: 'channel-token',
  };
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];

  beforeEach(() => {
    calls.length = 0;
    global.fetch = jest.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return jsonResponse({ name: 'Test Channel' });
    }) as typeof fetch;
  });

  afterEach(() => {
    delete process.env.CHANNEL_API_SERVICE_TOKEN;
    jest.restoreAllMocks();
  });

  it('reads CHANNEL_API_SERVICE_TOKEN from env and omits empty values', () => {
    process.env.CHANNEL_API_SERVICE_TOKEN = '  contour-fixture  ';
    expect(channelApiServiceHeaders()).toEqual({
      'X-1MSG-Service-Token': 'contour-fixture',
    });

    process.env.CHANNEL_API_SERVICE_TOKEN = '   ';
    expect(channelApiServiceHeaders()).toBeUndefined();
  });

  it('keeps the customer query token and does not put the contour token on ClientConfig', () => {
    process.env.CHANNEL_API_SERVICE_TOKEN = 'contour-fixture';
    const config = toClientConfig(credentials);
    expect(config.buildRequestUrl('/me')).toBe(
      'https://api.stage.1msg.io/ODI371267300/me?token=channel-token',
    );
    expect(config.buildRequestUrl('/me')).not.toContain('contour-fixture');
    expect(
      'headers' in config ? (config as { headers?: unknown }).headers : undefined,
    ).toBeUndefined();
  });

  it('sends X-1MSG-Service-Token on hosted Client SDK hops without changing the query token', async () => {
    process.env.CHANNEL_API_SERVICE_TOKEN = 'contour-fixture';
    const client = new Client(toClientConfig(credentials));
    attachChannelApiServiceToken(client);

    await client.profile.getMe(credentials.token);

    expect(calls[0]?.url).toBe('https://api.stage.1msg.io/ODI371267300/me?token=channel-token');
    expect(calls[0]?.url).not.toContain('contour-fixture');
    expect(contourHeader(calls[0]?.init)).toBe('contour-fixture');
  });

  it('does not attach contour headers when CHANNEL_API_SERVICE_TOKEN is empty', async () => {
    delete process.env.CHANNEL_API_SERVICE_TOKEN;
    const client = new Client(toClientConfig(credentials));
    attachChannelApiServiceToken(client);

    await client.profile.getMe(credentials.token);

    expect(contourHeader(calls[0]?.init)).toBeUndefined();
  });

  it('leaves the public SDK customer path without the contour token even when the env is set', async () => {
    process.env.CHANNEL_API_SERVICE_TOKEN = 'contour-fixture';
    const customer = new Client(
      new ClientConfig({
        baseUrl: credentials.baseUrl,
        instanceId: credentials.instanceId,
        token: credentials.token,
      }),
    );

    await customer.profile.getMe(credentials.token);

    expect(contourHeader(calls[0]?.init)).toBeUndefined();
    expect(calls[0]?.url).not.toContain('contour-fixture');
  });
});
