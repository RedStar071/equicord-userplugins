const { Native, modelContext } = vi.hoisted(() => {
  const modelContext = { registerTool: vi.fn() };
  const native = {
    startServer: vi.fn(async (_port: number, _token: string, _tools: object[]) => ({ ok: true as boolean, error: undefined as string | undefined })),
    stopServer: vi.fn(async () => {})
  };
  vi.stubGlobal('IS_WEB', false);
  vi.stubGlobal('VencordNative', { pluginHelpers: { AgentBridge: native } });
  vi.stubGlobal('document', { modelContext });
  return { Native: native, modelContext };
});

import { Alerts, channel, RestAPI, showToast, state } from '@webpack/common';

import plugin from '../src/index';
import { pluginLog } from '../src/LogPanel';
import { tools } from '../src/tools';

const flush = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  plugin.stop();
  plugin.settings.store.mcpServer = true;
  plugin.settings.store.port = 8765;
  plugin.settings.store.webMcp = true;
  vi.clearAllMocks();
});

describe('MCP server lifecycle', () => {
  test('starts the server when the plugin is enabled at runtime, before Equicord marks it enabled', async () => {
    plugin.start();
    await flush();

    expect(Native.startServer).toHaveBeenCalledTimes(1);
    expect(Native.startServer).toHaveBeenCalledWith(8765, plugin.settings.store.token, expect.any(Array));
  });

  test('restarts the server on the new port when the port setting changes while running', async () => {
    plugin.start();
    await flush();
    Native.startServer.mockClear();

    plugin.settings.store.port = 9000;
    plugin.settings.def.port.onChange();
    await flush();

    expect(Native.startServer).toHaveBeenCalledTimes(1);
    expect(Native.startServer).toHaveBeenCalledWith(9000, plugin.settings.store.token, expect.any(Array));
  });

  test.each(['mcpServer', 'port'] as const)('does not start the server when %s changes while the plugin is stopped', async (key) => {
    plugin.settings.def[key].onChange();
    await flush();

    expect(Native.startServer).not.toHaveBeenCalled();
  });

  test('does not start the server when the plugin stops while a restart is in flight', async () => {
    plugin.start();
    plugin.stop();
    await flush();

    expect(Native.startServer).not.toHaveBeenCalled();
    expect(Native.stopServer).toHaveBeenCalled();
  });
});

describe('WebMCP registration', () => {
  test('registers the tools again when the webMcp setting changes while running', () => {
    plugin.start();
    modelContext.registerTool.mockClear();

    plugin.settings.def.webMcp.onChange();

    expect(modelContext.registerTool).toHaveBeenCalled();
  });

  test('does not register the tools when the webMcp setting changes while the plugin is stopped', () => {
    plugin.settings.def.webMcp.onChange();

    expect(modelContext.registerTool).not.toHaveBeenCalled();
  });

  test('aborts the registered tools when the plugin stops', () => {
    plugin.start();
    const { signal } = modelContext.registerTool.mock.calls[0][1];

    plugin.stop();

    expect(signal.aborted).toBe(true);
  });
});

describe('action safeguard', () => {
  const CHANNEL = '300000000000000001';
  const MESSAGE = '400000000000000001';
  const reaction = { channel_id: CHANNEL, message_id: MESSAGE, emoji: '🔥' };
  const respond = (choice: 'onConfirm' | 'onCancel') =>
    vi.mocked(Alerts.show).mockImplementation((alert: Record<string, () => void>) => alert[choice]());

  beforeEach(() => {
    Object.assign(plugin.settings.store, {
      allowActions: true,
      confirmActions: false,
      pauseActions: false,
      pauseReason: '',
      maxActionsPerMinute: 10,
      minActionInterval: 0
    });
    state.channels = new Map([[CHANNEL, channel(CHANNEL)]]);
    pluginLog.clear();
  });

  test('while paused, every action tool is rejected before it runs and read tools keep working', async () => {
    plugin.settings.store.pauseActions = true;
    const results = await Promise.all(tools.map(async (t) => [t.name, (await plugin.runTool(t.name, {})).text] as const));
    const paused = results.filter(([, text]) => text.startsWith('The user has paused agent actions.')).map(([name]) => name);

    expect(paused.sort()).toEqual(['add_reaction', 'delete_message', 'edit_message', 'open_channel', 'send_message']);
    expect(await plugin.runTool('list_guilds', {})).toMatchObject({ isError: false });
  });

  test('a denied action does not count toward the window', async () => {
    Object.assign(plugin.settings.store, { confirmActions: true, maxActionsPerMinute: 1 });
    respond('onCancel');
    expect(await plugin.runTool('add_reaction', reaction)).toMatchObject({ isError: true, text: 'The user denied this action.' });

    respond('onConfirm');
    expect(await plugin.runTool('add_reaction', reaction)).toMatchObject({ isError: false });
    expect(await plugin.runTool('add_reaction', reaction)).toMatchObject({ isError: true, text: expect.stringContaining('Rate limit') });
  });

  test.each([
    ['HTTP 429', { status: 429, body: { message: 'You are being rate limited.', retry_after: 2 } }, 'Discord rate limited an action (HTTP 429)'],
    ['a captcha', { status: 400, body: { captcha_key: ['captcha-required'], captcha_sitekey: 'site' } }, 'Discord asked for a captcha']
  ])('pauses agent actions with a toast and a log entry when Discord answers with %s', async (_, discordError, reason) => {
    vi.mocked(RestAPI.put).mockRejectedValueOnce(discordError);

    expect(await plugin.runTool('add_reaction', reaction)).toMatchObject({ isError: true });

    expect(plugin.settings.store).toMatchObject({ pauseActions: true, pauseReason: reason });
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining(reason), variant: 'critical' }));
    expect(pluginLog.list()).toContainEqual(expect.objectContaining({ level: 'error', message: expect.stringContaining(reason) }));
    expect(await plugin.runTool('add_reaction', reaction)).toMatchObject({ isError: true, text: expect.stringContaining('paused') });
  });

  test('turning the pause off clears the automatic reason', () => {
    Object.assign(plugin.settings.store, { pauseActions: false, pauseReason: 'Discord asked for a captcha' });

    plugin.settings.def.pauseActions.onChange(false);

    expect(plugin.settings.store.pauseReason).toBe('');
  });
});
