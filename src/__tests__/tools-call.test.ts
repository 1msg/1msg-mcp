import { ClientConfig, type Client as ChatApiClient } from '@1msg/sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createMcpServer } from '../server';

interface MockChatApiClientBundle {
  client: ChatApiClient;
  sendMessage: jest.Mock<Promise<unknown>, unknown[]>;
  getMe: jest.Mock<Promise<unknown>, unknown[]>;
  listMessages: jest.Mock<Promise<unknown>, unknown[]>;
}

/** Jest mock Client with call tracking for MCP integration tests. */
function createMockChatApiClient(): MockChatApiClientBundle {
  const config = new ClientConfig({
    baseUrl: 'https://api.1msg.io',
    instanceId: 'TEST_INSTANCE',
    token: 'test-token',
  });

  const sendMessage = jest.fn<Promise<unknown>, unknown[]>().mockResolvedValue({
    sent: true,
    id: 'wamid.mock.message',
    message: 'queued',
  });

  const getMe = jest.fn<Promise<unknown>, unknown[]>().mockResolvedValue({
    name: 'Test Channel',
    phone: '79001234567',
  });

  const listMessages = jest.fn<Promise<unknown>, unknown[]>().mockResolvedValue({
    messages: [{ id: 'msg-1', body: 'hello' }],
  });

  const client = {
    config,
    sendMessage,
    messaging: {
      listMessages,
    },
    profile: {
      getMe,
    },
    flows: {},
    groups: {},
    templates: {},
  } as unknown as ChatApiClient;

  return { client, sendMessage, getMe, listMessages };
}

async function connectTestMcpClient(mock: MockChatApiClientBundle) {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createMcpServer(mock.client);
  await server.connect(serverTransport);

  const mcpClient = new Client({ name: 'mcp-test', version: '1.0.0' });
  await mcpClient.connect(clientTransport);

  return { mcpClient, server };
}

/** Exercise public MCP calls using fake SDK capabilities and isolated linked transports. */
describe('createMcpServer tools/call', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Check normalized recipient arguments and message content through the public MCP client. */
  it('dispatches send_message to ChatApiClient.sendMessage with normalized args', async () => {
    const mock = createMockChatApiClient();
    const { mcpClient, server } = await connectTestMcpClient(mock);

    const result = await mcpClient.callTool({
      name: 'send_message',
      arguments: {
        body: 'Hello MCP',
        chatId: '79001234567@c.us',
      },
    });

    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    expect(mock.sendMessage).toHaveBeenCalledWith({
      body: 'Hello MCP',
      chatId: '79001234567@c.us',
      quotedMsgId: undefined,
      phone: undefined,
    });
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ type: string; text?: string }>;
    expect(content[0]).toMatchObject({
      type: 'text',
    });
    const text = content[0]?.text ?? '';
    expect(text).toContain('wamid.mock.message');

    await mcpClient.close();
    await server.close();
  });

  /** Check profile dispatch uses the configured token and returns the SDK response as textual content. */
  it('dispatches get_me to profile.getMe', async () => {
    const mock = createMockChatApiClient();
    const { mcpClient, server } = await connectTestMcpClient(mock);

    const result = await mcpClient.callTool({
      name: 'get_me',
      arguments: {},
    });

    expect(mock.getMe).toHaveBeenCalledTimes(1);
    expect(mock.getMe).toHaveBeenCalledWith('test-token');
    expect(result.isError).toBeFalsy();
    const text = (result.content as Array<{ text: string }>)[0]?.text ?? '';
    expect(text).toContain('Test Channel');

    await mcpClient.close();
    await server.close();
  });

  /** Check list dispatch forwards authentication and returns messages through the public MCP transport. */
  it('dispatches list_messages to messaging.listMessages', async () => {
    const mock = createMockChatApiClient();
    const { mcpClient, server } = await connectTestMcpClient(mock);

    const result = await mcpClient.callTool({
      name: 'list_messages',
      arguments: {},
    });

    expect(mock.listMessages).toHaveBeenCalledTimes(1);
    expect(mock.listMessages.mock.calls[0]?.[0]).toBe('test-token');
    expect(result.isError).toBeFalsy();
    const text = (result.content as Array<{ text: string }>)[0]?.text ?? '';
    expect(text).toContain('msg-1');

    await mcpClient.close();
    await server.close();
  });

  /** Ensure invalid tool arguments produce MCP error content instead of an unintended SDK call. */
  it('returns tool error content when required args are missing', async () => {
    const mock = createMockChatApiClient();
    const { mcpClient, server } = await connectTestMcpClient(mock);

    const result = await mcpClient.callTool({
      name: 'send_message',
      arguments: {},
    });

    expect(mock.sendMessage).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    const text = (result.content as Array<{ text: string }>)[0]?.text ?? '';
    expect(text).toContain('body');

    await mcpClient.close();
    await server.close();
  });
});
