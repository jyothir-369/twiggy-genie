import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { env } from '@/lib/env';

export const resolveBaseUrl = () =>
  env.APP_URL || (process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : `http://localhost:${process.env.PORT || '3000'}`);

export async function createMcpClient(token: string, executionId?: string) {
  const start = Date.now();
  const client = new Client({ name: 'twiggy-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${resolveBaseUrl()}/mcp`), {
    requestInit: {
      headers: {
        authorization: `Bearer ${token}`,
      },
    },
  });
  try {
    await client.connect(transport);
    const durationMs = Date.now() - start;
    console.log('[DIAGNOSTIC]', JSON.stringify({
      event: 'mcp_connect',
      executionId: executionId || 'unknown',
      durationMs,
      success: true,
    }));
  } catch (err: any) {
    const durationMs = Date.now() - start;
    console.log('[DIAGNOSTIC]', JSON.stringify({
      event: 'mcp_connect',
      executionId: executionId || 'unknown',
      durationMs,
      success: false,
      error: 'MCP_CONNECTION_FAILED',
    }));
    throw err;
  }
  return { client, close: () => client.close() };
}
