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
import { forgetModals, rememberModal } from '../src/interactions';
import { forgetMessages, rememberMessage } from '../src/messages';
import { isAction } from '../src/safeguard';
import { tools } from '../src/tools';
import { pluginLog } from '../src/pluginLog';
import { commandIndex, modalCreate, pongReply } from './fixtures';

const flush = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  plugin.stop();
  plugin.settings.store.mcpServer = true;
  plugin.settings.store.port = 8765;
  plugin.settings.store.webMcp = true;
  vi.clearAllMocks();
  // clearAllMocks keeps implementations, and a test that answers the approval prompt must not answer the next one's.
  vi.mocked(Alerts.show).mockReset();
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
    forgetMessages();
    forgetModals();
    pluginLog.clear();
  });

  const actionNames = tools.filter(isAction).map((t) => t.name);

  test('the action tools include the interaction tools', () => {
    expect(actionNames).toEqual(
      expect.arrayContaining(['send_message', 'add_reaction', 'edit_message', 'delete_message', 'run_command', 'click_component', 'submit_modal'])
    );
    expect(actionNames).not.toContain('list_commands');
    expect(actionNames).not.toContain('wait_for_messages');
  });

  test('while paused, every action tool is rejected before it runs and read tools keep working', async () => {
    plugin.settings.store.pauseActions = true;
    const results = await Promise.all(tools.map(async (t) => [t.name, (await plugin.runTool(t.name, {})).text] as const));
    const paused = results.filter(([, text]) => text.startsWith('The user has paused agent actions.')).map(([name]) => name);

    expect(paused.sort()).toEqual([...actionNames].sort());
    expect(Alerts.show).not.toHaveBeenCalled();
    expect(RestAPI.post).not.toHaveBeenCalled();
  });

  test('while paused, read tools keep working, including list_commands and wait_for_messages', async () => {
    plugin.settings.store.pauseActions = true;
    state.commandIndex = { context: commandIndex };

    expect(await plugin.runTool('list_guilds', {})).toMatchObject({ isError: false });
    expect(await plugin.runTool('list_commands', { channel_id: CHANNEL })).toMatchObject({ isError: false });
    expect(await plugin.runTool('wait_for_messages', { channel_id: CHANNEL, timeout_ms: 0 })).toMatchObject({
      isError: false,
      data: { messages: [], timed_out: true }
    });
  });

  test('run_command waits out the interval before its prompt opens, then shows the full command', async () => {
    vi.useFakeTimers();
    try {
      Object.assign(plugin.settings.store, { confirmActions: true, minActionInterval: 5 });
      state.commandIndex = { context: commandIndex };
      respond('onConfirm');
      const command = { channel_id: CHANNEL, command: 'ping', timeout_ms: 0 };

      await plugin.runTool('run_command', command);
      Alerts.show.mockClear();
      const second = plugin.runTool('run_command', command);
      await vi.advanceTimersByTimeAsync(4000);
      expect(Alerts.show).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1000);
      expect(Alerts.show).toHaveBeenCalledTimes(1);
      expect(Alerts.show.mock.calls[0][0].body.props.children).toBe('Run this command in #general in WolfStar (WolfStar Beta):\n\n/ping');
      expect(await second).toMatchObject({ isError: false });
    } finally {
      vi.useRealTimers();
    }
  });

  describe('Discord rate limits on interaction tools', () => {
    const rateLimited = { status: 429, body: { message: 'You are being rate limited.', retry_after: 2 } };
    const reason = 'Discord rate limited an action (HTTP 429)';

    test.each([
      ['run_command', () => ({ channel_id: CHANNEL, command: 'ping', timeout_ms: 0 })],
      [
        'click_component',
        () => {
          rememberMessage(pongReply);
          return { channel_id: CHANNEL, message_id: pongReply.id, custom_id: 'ping:refresh', timeout_ms: 0 };
        }
      ],
      [
        'submit_modal',
        () => {
          rememberModal(modalCreate);
          return { modal_id: modalCreate.id, values: { 'feedback:subject': 'Bug', 'feedback:area': ['mod'] }, timeout_ms: 0 };
        }
      ]
    ])('a 429 from the interactions endpoint on %s pauses agent actions', async (name, args) => {
      state.commandIndex = { context: commandIndex };
      vi.mocked(RestAPI.post).mockRejectedValueOnce(rateLimited);

      expect(await plugin.runTool(name, args())).toMatchObject({ isError: true, text: expect.stringContaining('You are being rate limited.') });

      expect(plugin.settings.store).toMatchObject({ pauseActions: true, pauseReason: reason });
      expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining(reason), variant: 'critical' }));
      expect(pluginLog.list()).toContainEqual(expect.objectContaining({ level: 'error', message: expect.stringContaining(`on ${name}`) }));
      expect(await plugin.runTool(name, args())).toMatchObject({ isError: true, text: expect.stringContaining('paused') });
      expect(RestAPI.post).toHaveBeenCalledTimes(1);
    });

    test('a captcha from the interactions endpoint pauses agent actions', async () => {
      state.commandIndex = { context: commandIndex };
      vi.mocked(RestAPI.post).mockRejectedValueOnce({ status: 400, body: { captcha_key: ['captcha-required'], captcha_sitekey: 'site' } });

      await plugin.runTool('run_command', { channel_id: CHANNEL, command: 'ping', timeout_ms: 0 });

      expect(plugin.settings.store).toMatchObject({ pauseActions: true, pauseReason: 'Discord asked for a captcha' });
    });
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

describe('actions', () => {
  const ping = { channel_id: '300000000000000001', command: 'ping', timeout_ms: 0 };
  const prompt = () => Alerts.show.mock.calls[0][0] as { body: { props: { children: string } }; onConfirm(): void; onCancel(): void };

  beforeEach(() => {
    state.channels = new Map([['300000000000000001', channel('300000000000000001')]]);
    state.commandIndex = { context: commandIndex };
    Object.assign(plugin.settings.store, {
      allowActions: true,
      confirmActions: true,
      pauseActions: false,
      maxActionsPerMinute: 10,
      minActionInterval: 0
    });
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
