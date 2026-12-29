import { hashIdentifier, logRequest } from '../logging';

/** Cover redaction through the public structured logger. */
describe('logging redaction', () => {
  /** Tokens and obvious PII must never appear in the structured log line. */
  it('redacts tokens and PII fields', () => {
    const lines: string[] = [];
    /** Capture the JSON log line written to stdout. */
    const write = jest.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      lines.push(String(chunk));
      return true;
    });
    try {
      logRequest({
        requestId: 'log-test',
        authorization: 'Bearer abc',
        token: 'tok',
        phone: '12025550123',
        body: 'hello world',
        tool: 'send_message',
        nested: { apiKey: 'x', count: 1 },
        'X-1MSG-Service-Token': 'contour-fixture',
        CHANNEL_API_SERVICE_TOKEN: 'contour-fixture',
      });
    } finally {
      write.mockRestore();
    }

    const redacted = JSON.parse(lines.join('')) as Record<string, unknown>;
    expect(redacted.authorization).toBe('[redacted]');
    expect(redacted.token).toBe('[redacted]');
    expect(redacted['X-1MSG-Service-Token']).toBe('[redacted]');
    expect(redacted.CHANNEL_API_SERVICE_TOKEN).toBe('[redacted]');
    expect(redacted.phone).toBe('[redacted-pii]');
    expect(redacted.body).toBe('[redacted-pii]');
    expect(redacted.tool).toBe('send_message');
    expect((redacted.nested as Record<string, unknown>).apiKey).toBe('[redacted]');
    expect((redacted.nested as Record<string, unknown>).count).toBe(1);
  });

  /** Correlation hashes must be stable and must not echo the raw identifier. */
  it('hashes identifiers stably', () => {
    expect(hashIdentifier('ODI1')).toBe(hashIdentifier('ODI1'));
    expect(hashIdentifier('ODI1')).not.toBe(hashIdentifier('ODI2'));
  });
});
