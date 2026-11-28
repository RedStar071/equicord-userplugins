import { createServer } from 'node:net';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { IpcMainInvokeEvent } from 'electron';

import { clearLogs, getLogs, startServer, stopServer } from '../src/native';

const TOKEN = 'a'.repeat(64);
const MODERN = '2026-07-28';
const TOOLS = [
  { name: 'get_context', description: 'Context.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'send_message', description: 'Send.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: false } }
];
const META = {
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1.0.0' },
  'io.modelcontextprotocol/clientCapabilities': {}
};

const runTool = vi.fn(async (name: string, args: object) => ({ isError: false, text: JSON.stringify({ name, args }), data: { name, args } }));
const sender = {
  isDestroyed: () => false,
  executeJavaScript: vi.fn(async (code: string) => new Function('Vencord', `return ${code}`)({ Plugins: { plugins: { AgentBridge: { runTool } } } }))
};
const event = { sender } as unknown as IpcMainInvokeEvent;

let url: string;

function freePort() {
  return new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

async function rpc(body: object, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${TOKEN}`,
      ...headers
    },
    body: JSON.stringify(body)
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

const modernHeaders = (method: string, name?: string): Record<string, string> => ({
  'mcp-protocol-version': MODERN,
  'mcp-method': method,
  ...(name && { 'mcp-name': name })
});

beforeEach(async () => {
  const port = await freePort();
  url = `http://127.0.0.1:${port}/mcp`;
  await expect(startServer(event, port, TOKEN, TOOLS)).resolves.toEqual({ ok: true });
});

afterEach(() => {
  stopServer();
  clearLogs();
  vi.clearAllMocks();
});

/** Waits for request log lines, which the server writes when a response closes, and returns the last one. */
async function requestLog(count = 1) {
  const requests = () => getLogs().filter((e) => e.message.startsWith('POST '));
  await vi.waitFor(() => expect(requests()).toHaveLength(count));
  return requests().at(-1)!;
}

describe('startServer', () => {
  test('rejects invalid arguments', async () => {
    await expect(startServer(event, 80, TOKEN, TOOLS)).resolves.toMatchObject({ ok: false });
    await expect(startServer(event, 9000, 'short', TOOLS)).resolves.toMatchObject({ ok: false });
    await expect(startServer(event, 9000, TOKEN, [{}])).resolves.toMatchObject({ ok: false });
  });

  test('reports a port that is already taken', async () => {
    const port = await freePort();
    const blocker = createServer().listen(port, '127.0.0.1');
    await new Promise((resolve) => blocker.once('listening', resolve));
    await expect(startServer(event, port, TOKEN, TOOLS)).resolves.toEqual({ ok: false, error: `Port ${port} is already in use.` });
    blocker.close();
  });

  test('stops listening after stopServer', async () => {
    stopServer();
    await expect(fetch(url, { method: 'POST' })).rejects.toThrow();
  });
});

describe('transport security', () => {
  test('requires the bearer token', async () => {
    const res = await fetch(url, { method: 'POST', body: '{}', headers: { authorization: 'Bearer nope' } });
    expect(res.status).toBe(401);
  });

  test('rejects foreign origins', async () => {
    const { status } = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example' });
    expect(status).toBe(403);
  });

  test('allows localhost origins', async () => {
    const { status } = await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'http://localhost:3000' });
    expect(status).toBe(200);
  });

  test('answers GET with 405', async () => {
    const res = await fetch(url, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(res.status).toBe(405);
  });

  test('caps the request body', async () => {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: 'x'.repeat(2 * 1024 * 1024) });
    expect(res.status).toBe(413);
  });

  test('rejects malformed JSON', async () => {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: '{nope' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: number } }).error.code).toBe(-32700);
  });
});

describe('legacy protocol', () => {
  test('negotiates a supported version on initialize', async () => {
    const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } });
    expect(body.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'equicord-agent-bridge' } });
  });

  test('falls back to its newest legacy version', async () => {
    const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2099-01-01' } });
    expect(body.result.protocolVersion).toBe('2025-11-25');
  });

  test('accepts notifications with 202', async () => {
    const { status } = await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(status).toBe(202);
  });

  test('lists tools without cache fields', async () => {
    const { body } = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, { 'mcp-protocol-version': '2025-11-25' });
    expect(body.result).toEqual({ tools: TOOLS });
  });

  test('passes hostile arguments to the renderer intact', async () => {
    const args = { content: '</script> "\'`${x}` \\ ' };
    const { body } = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_context', arguments: args } });
    expect(runTool).toHaveBeenCalledWith('get_context', args);
    expect(body.result).toMatchObject({ isError: false, structuredContent: { name: 'get_context', args } });
  });

  test('returns tool errors as results', async () => {
    runTool.mockResolvedValueOnce({ isError: true, text: 'The user denied this action.' } as never);
    const { body } = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'send_message', arguments: {} } });
    expect(body.result).toEqual({ content: [{ type: 'text', text: 'The user denied this action.' }], isError: true });
  });

  test('rejects unknown tools and methods', async () => {
    expect((await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'rm_rf' } })).body.error.code).toBe(-32602);
    const unknown = await rpc({ jsonrpc: '2.0', id: 6, method: 'foo/bar' });
    expect(unknown).toMatchObject({ status: 200, body: { error: { code: -32601 } } });
  });

  test('reports a renderer that cannot run the tool', async () => {
    sender.executeJavaScript.mockRejectedValueOnce(new Error('Script failed to execute'));
    const { body } = await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_context', arguments: {} } });
    expect(body.error.code).toBe(-32603);
  });
});

describe('modern protocol', () => {
  test('server/discover advertises every version', async () => {
    const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: META } }, modernHeaders('server/discover'));
    expect(body.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [MODERN, '2025-11-25', '2025-06-18', '2025-03-26'],
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'equicord-agent-bridge' } }
    });
  });

  test('tools/list carries cache fields', async () => {
    const { body } = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: { _meta: META } }, modernHeaders('tools/list'));
    expect(body.result).toMatchObject({ tools: TOOLS, ttlMs: 60_000, cacheScope: 'private', resultType: 'complete' });
  });

  test('accepts a base64 Mcp-Name', async () => {
    const name = `=?base64?${Buffer.from('get_context').toString('base64')}?=`;
    const { body } = await rpc(
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_context', arguments: {}, _meta: META } },
      modernHeaders('tools/call', name)
    );
    expect(body.result).toMatchObject({ resultType: 'complete', isError: false });
  });

  test.each([
    ['Mcp-Name', modernHeaders('tools/call', 'send_message')],
    ['Mcp-Method', modernHeaders('tools/list', 'get_context')]
  ])('rejects a mismatched %s header', async (_, headers) => {
    const { status, body } = await rpc(
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'get_context', arguments: {}, _meta: META } },
      headers
    );
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32020);
  });

  test('rejects a request whose _meta version does not match the header', async () => {
    const { status, body } = await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} }, modernHeaders('tools/list'));
    expect(status).toBe(400);
    expect(body.error.code).toBe(-32020);
  });

  test('rejects unknown protocol versions', async () => {
    const { status, body } = await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/list' }, { 'mcp-protocol-version': '1900-01-01' });
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: -32022, data: { requested: '1900-01-01' } });
  });

  test('answers unknown methods with 404', async () => {
    const { status, body } = await rpc({ jsonrpc: '2.0', id: 7, method: 'foo/bar', params: { _meta: META } }, modernHeaders('foo/bar'));
    expect(status).toBe(404);
    expect(body.error.code).toBe(-32601);
  });
});

describe('official MCP SDK client', () => {
  test('connects, lists, and calls tools', async () => {
    const client = new Client({ name: 'sdk-test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
    expect(client.getServerVersion()).toMatchObject({ name: 'equicord-agent-bridge' });
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['get_context', 'send_message']);
    expect(await client.callTool({ name: 'get_context', arguments: {} })).toMatchObject({ isError: false });
    await client.close();
  });
});

describe('logs', () => {
  test('records a server that starts and stops', () => {
    stopServer();
    const messages = getLogs().map((e) => e.message);
    expect(messages.some((m) => m.startsWith('Listening on http://127.0.0.1:'))).toBe(true);
    expect(messages.at(-1)).toBe('Stopped.');
  });

  test('records why the server did not start', async () => {
    await startServer(event, 80, TOKEN, TOOLS);
    expect(getLogs().at(-1)).toMatchObject({ level: 'error', source: 'server', message: 'Did not start: Port must be between 1024 and 65535.' });
  });

  test('records the method, tool, argument keys, era, and status of a tool call', async () => {
    await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { channel_id: '1' } } });
    expect(await requestLog()).toMatchObject({
      level: 'info',
      message: expect.stringMatching(/^POST tools\/call get_context \{channel_id\} \(legacy\) → 200 in \d+ ms$/)
    });
  });

  test('marks modern requests', async () => {
    await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: META } }, modernHeaders('tools/list'));
    expect((await requestLog()).message).toMatch(/^POST tools\/list \(modern\) → 200/);
  });

  test.each([
    ['a bad token', { authorization: 'Bearer nope' }, '401', 'Missing or invalid bearer token.'],
    ['a foreign origin', { origin: 'https://evil.example' }, '403', 'Origin not allowed.'],
    ['an unsupported protocol version', { 'mcp-protocol-version': '1900-01-01' }, '400', 'Unsupported protocol version']
  ])('logs a warning for %s', async (_, headers, status, reason) => {
    await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, headers);
    const entry = await requestLog();
    expect(entry.level).toBe('warn');
    expect(entry.message).toContain(`→ ${status} in`);
    expect(entry.message).toContain(reason);
  });

  test('logs a warning for malformed JSON', async () => {
    await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body: '{nope' });
    expect(await requestLog()).toMatchObject({ level: 'warn', message: expect.stringContaining('→ 400 in') });
  });

  test('never contains the token, the Authorization header, or argument values', async () => {
    await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_message', arguments: { content: 'secret message body' } } });
    await rpc({ jsonrpc: '2.0', id: 2, method: 'ping' }, { authorization: `Bearer ${'b'.repeat(64)}` });
    await requestLog(2);
    const text = JSON.stringify(getLogs());
    expect(text).toContain('send_message');
    for (const secret of [TOKEN, 'b'.repeat(64), 'Bearer', 'secret message body']) expect(text).not.toContain(secret);
  });

  test('clearLogs empties the buffer', async () => {
    await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' });
    await requestLog();
    clearLogs();
    expect(getLogs()).toEqual([]);
  });
});
