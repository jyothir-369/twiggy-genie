import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { env } from '@/lib/env';

export const resolveBaseUrl = () =>
  env.APP_URL || (process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : 'http://localhost:3000');

export async function createMcpClient(token: string) {
  const client = new Client({ name: 'twiggy-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${resolveBaseUrl()}/mcp`), {
    requestInit: {
      headers: {
        authorization: `Bearer ${token}`,
      },
    },
  });
  await client.connect(transport);
  return { client, close: () => client.close() };
}
