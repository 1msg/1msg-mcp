import type { IncomingMessage } from 'node:http';

import { McpAuthError, resolveRequestConfig } from '../auth';

/** Build lowercase request headers the same way Node exposes them to the auth helpers. */
function headers(map: Record<string, string>): IncomingMessage['headers'] {
  const out: IncomingMessage['headers'] = {};
  for (const [key, value] of Object.entries(map)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

const host = { baseUrl: 'https://api.1msg.io' };

/** Cover credential parsing through the public request-config entrypoint. */
describe('MCP HTTP auth', () => {
  /** Bearer tokens in Authorization must become the channel credential. */
  it('extracts Bearer token', () => {
    expect(
      resolveRequestConfig(
        host,
        headers({ authorization: 'Bearer secret-token', 'x-instance-id': 'ODI1' }),
      ).token,
    ).toBe('secret-token');
  });

  /** X-API-Key remains a supported credential header for Chat API parity. */
  it('accepts X-API-Key', () => {
    expect(
      resolveRequestConfig(host, headers({ 'x-api-key': 'key-1', 'x-instance-id': 'ODI1' })).token,
    ).toBe('key-1');
  });

  /** The public instance-id alias must resolve the same channel id. */
  it('accepts X-1msg-Instance-Id alias', () => {
    expect(
      resolveRequestConfig(
        host,
        headers({ authorization: 'Bearer tok', 'x-1msg-instance-id': 'ODI2' }),
      ).instanceId,
    ).toBe('ODI2');
  });

  /** The deprecated Chat API instance header must still resolve. */
  it('accepts deprecated X-Chat-Api-Instance-Id alias', () => {
    expect(
      resolveRequestConfig(
        host,
        headers({ authorization: 'Bearer tok', 'x-chat-api-instance-id': 'ODI3' }),
      ).instanceId,
    ).toBe('ODI3');
  });

  /** A request without an instance id must fail before any upstream call. */
  it('requires instance id header', () => {
    expect(() => resolveRequestConfig(host, headers({ authorization: 'Bearer tok' }))).toThrow(
      McpAuthError,
    );
    expect(
      resolveRequestConfig(host, headers({ authorization: 'Bearer tok', 'x-instance-id': 'ODI1' }))
        .instanceId,
    ).toBe('ODI1');
  });

  /** Host defaults plus request headers must produce the SDK client config. */
  it('builds request config from host + headers', () => {
    const config = resolveRequestConfig(
      { baseUrl: 'https://api.1msg.io' },
      headers({
        authorization: 'Bearer tok',
        'x-instance-id': 'INST',
      }),
    );
    expect(config).toEqual({
      baseUrl: 'https://api.1msg.io',
      token: 'tok',
      instanceId: 'INST',
    });
  });

  /** A sandbox override must normalize onto the public sandbox host. */
  it('allows sandbox.1msg.io via X-1msg-Base-Url', () => {
    const config = resolveRequestConfig(
      { baseUrl: 'https://api.1msg.io' },
      headers({
        authorization: 'Bearer tok',
        'x-instance-id': 'HEI123',
        'x-1msg-base-url': 'http://sandbox.1msg.io',
      }),
    );
    expect(config.baseUrl).toBe('https://sandbox.1msg.io');
  });

  /** An override outside the public 1msg hosts must be rejected. */
  it('rejects non-public X-1msg-Base-Url overrides', () => {
    expect(() =>
      resolveRequestConfig(
        { baseUrl: 'https://api.1msg.io' },
        headers({
          authorization: 'Bearer tok',
          'x-instance-id': 'INST',
          'x-1msg-base-url': 'https://evil.example',
        }),
      ),
    ).toThrow(/Unsupported X-1msg-Base-Url/);
  });
});
