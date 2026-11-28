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

import { Alerts, channel, RestAPI, state } from '@webpack/common';

import plugin from '../src/index';
import { commandIndex } from './fixtures';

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

describe('actions', () => {
  const ping = { channel_id: '300000000000000001', command: 'ping', timeout_ms: 0 };
  const prompt = () => Alerts.show.mock.calls[0][0] as { body: { props: { children: string } }; onConfirm(): void; onCancel(): void };

  beforeEach(() => {
    state.channels = new Map([['300000000000000001', channel('300000000000000001')]]);
    state.commandIndex = { context: commandIndex };
    plugin.settings.store.allowActions = true;
    plugin.settings.store.confirmActions = true;
  });

  test('refuses actions when the user turned them off, without asking or sending', async () => {
    plugin.settings.store.allowActions = false;
    expect(await plugin.runTool('run_command', ping)).toEqual({
      isError: true,
      text: 'The user has turned off agent actions. Only read tools are available.'
    });
    expect(Alerts.show).not.toHaveBeenCalled();
    expect(RestAPI.post).not.toHaveBeenCalled();
  });

  test('shows the full command in the approval prompt and sends it once allowed', async () => {
    const result = plugin.runTool('run_command', ping);
    await vi.waitFor(() => expect(Alerts.show).toHaveBeenCalled());
    expect(prompt().body.props.children).toBe('Run this command in #general in WolfStar (WolfStar Beta):\n\n/ping');
    prompt().onConfirm();
    expect(await result).toMatchObject({ isError: false, data: { status: 'sent' } });
    expect(RestAPI.post).toHaveBeenCalledTimes(1);
  });

  test('does not send a denied command', async () => {
    const result = plugin.runTool('run_command', ping);
    await vi.waitFor(() => expect(Alerts.show).toHaveBeenCalled());
    prompt().onCancel();
    expect(await result).toEqual({ isError: true, text: 'The user denied this action.' });
    expect(RestAPI.post).not.toHaveBeenCalled();
  });

  test('rejects bad arguments before asking', async () => {
    expect(await plugin.runTool('run_command', { ...ping, command: 'nope' })).toEqual({
      isError: true,
      text: 'Unknown command /nope. Call list_commands to see the commands in this channel.'
    });
    expect(Alerts.show).not.toHaveBeenCalled();
  });

  test('marks interaction tools as destructive and the new readers as read only for MCP', async () => {
    plugin.start();
    await flush();
    const listed = Native.startServer.mock.calls[0][2] as { name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }[];
    const hints = Object.fromEntries(listed.map((t) => [t.name, t.annotations]));
    for (const name of ['run_command', 'click_component', 'submit_modal'])
      expect(hints[name]).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    for (const name of ['list_commands', 'wait_for_messages']) expect(hints[name]).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });
});
