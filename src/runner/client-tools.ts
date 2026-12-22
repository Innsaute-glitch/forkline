// Hands the client's tools to Claude Code as an in-process MCP server. It only lists them: the
// client runs its own tools, so a call that ever arrived here would be answered with an error.
// Hand-written because the SDK's `tool()` rebuilds each schema and changes it.
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import type { ClientTool } from '../types.js';

/** The server name. It never reaches the model: `CLAUDE_ENV.mcpNoPrefix` keeps tool names bare. */
export const CLIENT_SERVER = 'client';

interface Message {
  id?: string | number;
  method?: string;
  params?: { protocolVersion?: string };
}

/** The part of the MCP transport used here. */
interface Transport {
  onmessage?: (message: Message) => void;
  start?: () => Promise<void>;
  send: (message: unknown) => Promise<void>;
}

const METHOD_NOT_FOUND = -32601;

export function clientToolServer(tools: readonly ClientTool[]): McpSdkServerConfigWithInstance {
  const answer = (message: Message): Record<string, unknown> => {
    switch (message.method) {
      case 'initialize':
        return {
          result: {
            protocolVersion: message.params?.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: CLIENT_SERVER, version: '1' },
          },
        };
      case 'tools/list':
        // `alwaysLoad`: never held back behind Claude Code's own tool search.
        return { result: { tools: tools.map((tool) => ({ ...tool, _meta: { 'anthropic/alwaysLoad': true } })) } };
      case 'ping':
        return { result: {} };
      default:
        return { error: { code: METHOD_NOT_FOUND, message: 'the client runs its own tools' } };
    }
  };
  const instance = {
    async connect(transport: Transport): Promise<void> {
      transport.onmessage = (message) => {
        // Notifications and responses need no answer.
        if (message.id === undefined || message.method === undefined) return;
        void transport.send({ jsonrpc: '2.0', id: message.id, ...answer(message) }).catch(() => undefined);
      };
      await transport.start?.();
    },
    async close(): Promise<void> {},
  };
  return {
    type: 'sdk',
    name: CLIENT_SERVER,
    instance: instance as unknown as McpSdkServerConfigWithInstance['instance'],
  };
}
