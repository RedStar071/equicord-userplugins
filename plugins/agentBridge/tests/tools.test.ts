import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { sendMessage } from '@utils/discord';
import { channel, FluxDispatcher, NavigationRouter, RestAPI, resetFlux, state } from '@webpack/common';

import { forgetModals, rememberModal } from '../src/interactions';
import { forgetMessages, rememberMessage } from '../src/messages';
import { ToolError, tools } from '../src/tools';
import { APP, commandIndex, ephemeralPanel, INTERACTION, modalCreate, mod, NONCE, pongReply } from './fixtures';

const GUILD = '100000000000000001';
const CHANNEL = '300000000000000001';
const DM = '300000000000000002';
const MESSAGE = '400000000000000001';

const tool = (name: string) => {
  const found = tools.find((t) => t.name === name);
  if (!found) throw new Error(`Missing tool ${name}`);
  return found;
};

const rawMessage = (authorId = state.me.id) => ({
  id: MESSAGE,
  channel_id: CHANNEL,
  content: 'hello',
  timestamp: '2026-11-28T14:00:00.000Z',
  edited_timestamp: null,
  author: { id: authorId, username: 'red', global_name: 'Red' },
  attachments: [{ filename: 'a.png', url: 'https://cdn.example/a.png' }],
  embeds: [{ title: 'Hi' }],
  message_reference: { message_id: '400000000000000000' },
  reactions: [
    { emoji: { id: null, name: '🔥' }, count: 2, me: true },
    { emoji: { id: '500000000000000001', name: 'wolf' }, count: 1, me: false }
  ]
});

beforeEach(() => {
  resetFlux();
  forgetMessages();
  forgetModals();
  state.commandIndex = { context: commandIndex };
  state.users = new Map();
  state.canSend = true;
  state.channels = new Map([
    [CHANNEL, channel(CHANNEL)],
    ['300000000000000003', channel('300000000000000003', { name: 'Lounge', type: 2 })],
    [DM, channel(DM, { name: '', guild_id: undefined, type: 1, recipients: [state.me.id] })]
  ]);
  vi.clearAllMocks();
});

describe('tool definitions', () => {
  test('names are unique and schemas are objects', () => {
    expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
    for (const t of tools) expect(t.inputSchema.type).toBe('object');
  });

  test.each([
    ['run_command', { channel_id: CHANNEL, command: 'mod ban', options: { ban: { user: '200000000000000002' } }, timeout_ms: 0 }],
    ['click_component', { channel_id: CHANNEL, message_id: MESSAGE, custom_id: 'settings:lang', values: ['it'] }],
    ['submit_modal', { modal_id: '1310000000000000200', values: { 'feedback:area': ['mod'], 'feedback:subject': 'Bug' } }],
    ['wait_for_messages', { channel_id: CHANNEL, after: MESSAGE, timeout_ms: 60_000 }],
    ['list_commands', { channel_id: CHANNEL, query: 'ban' }]
  ])('the %s schema is valid JSON Schema and accepts a real call', (name, args) => {
    const validate = new AjvJsonSchemaValidator().getValidator(tool(name).inputSchema);
    expect(validate(args)).toMatchObject({ valid: true });
    expect(validate({ ...args, channel_id: 'general', modal_id: 'x' })).toMatchObject({ valid: false });
  });

  test('every action asks for confirmation except navigation', () => {
    const actions = tools.filter((t) => !t.readOnly && t.name !== 'open_channel');
    expect(actions.length).toBeGreaterThan(0);
    for (const t of actions) expect(t.confirm, t.name).toBeTypeOf('function');
  });

  test('tools that return other people’s content are flagged untrusted', () => {
    expect(tool('read_messages').untrusted).toBe(true);
    expect(tool('search_messages').untrusted).toBe(true);
  });
});

describe('read tools', () => {
  test('get_context describes the user and location', async () => {
    expect(await tool('get_context').run({})).toMatchObject({
      user: { id: state.me.id, username: 'red' },
      current_guild: { id: GUILD, name: 'WolfStar' },
      current_channel: { id: CHANNEL, name: '#general in WolfStar', can_send: true }
    });
  });

  test('list_channels returns text and voice channels and rejects unknown servers', async () => {
    expect(await tool('list_channels').run({ guild_id: GUILD })).toMatchObject({ channels: [{ id: CHANNEL }, { id: '300000000000000003' }] });
    expect(() => tool('list_channels').run({ guild_id: '199999999999999999' })).toThrow(ToolError);
  });

  test('list_dms names DMs by their recipients', async () => {
    expect(await tool('list_dms').run({})).toEqual({
      channels: [{ id: DM, name: 'red', type: 1, guild_id: null, parent_id: null, can_send: true }]
    });
  });

  test('read_messages formats the REST response', async () => {
    RestAPI.get.mockResolvedValueOnce({ body: [rawMessage()] });
    const result = await tool('read_messages').run({ channel_id: CHANNEL, limit: 5, before: MESSAGE });
    expect(RestAPI.get).toHaveBeenCalledWith({ url: `/channels/${CHANNEL}/messages`, query: { limit: 5, before: MESSAGE } });
    expect(result).toEqual({
      messages: [
        {
          id: MESSAGE,
          channel_id: CHANNEL,
          author: { id: state.me.id, username: 'red', display_name: 'Red', bot: false },
          content: 'hello',
          timestamp: '2026-11-28T14:00:00.000Z',
          edited: false,
          reply_to: '400000000000000000',
          flags: 0,
          ephemeral: false,
          loading: false,
          application_id: null,
          interaction: null,
          attachments: [{ filename: 'a.png', url: 'https://cdn.example/a.png' }],
          embeds: [{ title: 'Hi', fields: [] }],
          components: [],
          reactions: [
            { emoji: '🔥', count: 2, me: true },
            { emoji: 'wolf:500000000000000001', count: 1, me: false }
          ]
        }
      ]
    });
  });

  test('read_messages adds the ephemeral messages the client holds, newest first', async () => {
    rememberMessage(ephemeralPanel);
    rememberMessage(pongReply);
    RestAPI.get.mockResolvedValueOnce({ body: [pongReply, rawMessage()] });
    const { messages } = (await tool('read_messages').run({ channel_id: CHANNEL })) as { messages: { id: string; ephemeral: boolean }[] };
    expect(messages.map((m) => [m.id, m.ephemeral])).toEqual([
      [ephemeralPanel.id, true],
      [pongReply.id, false],
      [MESSAGE, false]
    ]);
  });

  test('read_messages leaves out ephemeral messages outside the page', async () => {
    rememberMessage(ephemeralPanel);
    RestAPI.get.mockResolvedValueOnce({ body: [rawMessage()] });
    const { messages } = (await tool('read_messages').run({ channel_id: CHANNEL, before: '400000000000000055' })) as { messages: { id: string }[] };
    expect(messages.map((m) => m.id)).toEqual([MESSAGE]);
  });

  test.each([
    [{ channel_id: 'abc' }, 'channel_id must be a Discord ID string.'],
    [{ channel_id: CHANNEL, limit: 0 }, 'limit must be an integer from 1 to 100.'],
    [{ channel_id: CHANNEL, limit: 2.5 }, 'limit must be an integer from 1 to 100.'],
    [{ channel_id: '399999999999999999' }, 'Channel not found or not visible to you.']
  ])('read_messages validates %o', async (args, message) => {
    await expect(tool('read_messages').run(args)).rejects.toThrow(message);
  });

  test('search_messages needs a scope and handles indexing', async () => {
    await expect(tool('search_messages').run({ query: 'hi' })).rejects.toThrow('Pass guild_id or channel_id.');
    RestAPI.get.mockResolvedValueOnce({ status: 202, body: {} });
    expect(await tool('search_messages').run({ query: 'hi', guild_id: GUILD })).toEqual({ indexing: true, messages: [] });
    RestAPI.get.mockResolvedValueOnce({ status: 200, body: { total_results: 1, messages: [[rawMessage()]] } });
    expect(await tool('search_messages').run({ query: 'hi', guild_id: GUILD, channel_id: CHANNEL })).toMatchObject({ total_results: 1 });
    expect(RestAPI.get).toHaveBeenLastCalledWith({ url: `/guilds/${GUILD}/messages/search`, query: { content: 'hi', channel_id: CHANNEL } });
  });
});

describe('action tools', () => {
  test('send_message sends replies through Discord', async () => {
    const result = await tool('send_message').run({ channel_id: CHANNEL, content: 'hey', reply_to_message_id: MESSAGE });
    expect(sendMessage).toHaveBeenCalledWith(CHANNEL, { content: 'hey' }, true, {
      messageReference: { channel_id: CHANNEL, message_id: MESSAGE, guild_id: GUILD }
    });
    expect(result).toEqual({ sent: true, message_id: '400000000000000009' });
  });

  test('send_message respects permissions and length', async () => {
    await expect(tool('send_message').run({ channel_id: CHANNEL, content: 'x'.repeat(2001) })).rejects.toThrow('at most 2000');
    await expect(tool('send_message').run({ channel_id: CHANNEL, content: '   ' })).rejects.toThrow('non empty');
    state.canSend = false;
    await expect(tool('send_message').run({ channel_id: CHANNEL, content: 'hey' })).rejects.toThrow("can't send");
  });

  test('send_message confirmation shows the target and text', () => {
    expect(tool('send_message').confirm?.({ channel_id: CHANNEL, content: 'hey' })).toBe('Send to #general in WolfStar:\n\nhey');
  });

  test.each([
    ['🔥', encodeURIComponent('🔥')],
    ['wolf:500000000000000001', 'wolf:500000000000000001']
  ])('add_reaction encodes %s', async (emoji, encoded) => {
    await tool('add_reaction').run({ channel_id: CHANNEL, message_id: MESSAGE, emoji });
    expect(RestAPI.put).toHaveBeenCalledWith({ url: `/channels/${CHANNEL}/messages/${MESSAGE}/reactions/${encoded}/@me` });
  });

  test('edit_message and delete_message only touch your own messages', async () => {
    RestAPI.get.mockResolvedValue({ body: [rawMessage('299999999999999999')] });
    await expect(tool('edit_message').run({ channel_id: CHANNEL, message_id: MESSAGE, content: 'new' })).rejects.toThrow('your own messages');
    await expect(tool('delete_message').run({ channel_id: CHANNEL, message_id: MESSAGE })).rejects.toThrow('your own messages');
    expect(RestAPI.patch).not.toHaveBeenCalled();
    expect(RestAPI.del).not.toHaveBeenCalled();

    RestAPI.get.mockResolvedValue({ body: [rawMessage()] });
    await tool('edit_message').run({ channel_id: CHANNEL, message_id: MESSAGE, content: 'new' });
    expect(RestAPI.patch).toHaveBeenCalledWith({ url: `/channels/${CHANNEL}/messages/${MESSAGE}`, body: { content: 'new' } });
    await tool('delete_message').run({ channel_id: CHANNEL, message_id: MESSAGE });
    expect(RestAPI.del).toHaveBeenCalledWith({ url: `/channels/${CHANNEL}/messages/${MESSAGE}` });
  });

  test('open_channel navigates to guild channels and DMs', async () => {
    await tool('open_channel').run({ channel_id: CHANNEL, message_id: MESSAGE });
    expect(NavigationRouter.transitionTo).toHaveBeenLastCalledWith(`/channels/${GUILD}/${CHANNEL}/${MESSAGE}`);
    await tool('open_channel').run({ channel_id: DM });
    expect(NavigationRouter.transitionTo).toHaveBeenLastCalledWith(`/channels/@me/${DM}`);
  });
});

/** Answers the interaction POST like the gateway would, then lets the request return. */
const gateway = (...events: object[]) =>
  RestAPI.post.mockImplementationOnce(async () => {
    for (const event of events) await FluxDispatcher.dispatch(event as never);
    return { status: 204 };
  });

const ack = [
  { type: 'INTERACTION_CREATE', id: INTERACTION, nonce: NONCE },
  { type: 'INTERACTION_SUCCESS', id: INTERACTION, nonce: NONCE }
];

describe('commands', () => {
  test('list_commands groups the channel commands by application', async () => {
    const result = (await tool('list_commands').run({ channel_id: CHANNEL, query: 'mod' })) as { applications: object[] };
    expect(result.applications).toEqual([
      {
        id: APP,
        name: 'WolfStar Beta',
        bot_id: APP,
        commands: [
          expect.objectContaining({
            name: 'mod',
            id: mod.id,
            application_id: APP,
            version: mod.version,
            type: 'chat_input',
            options: [
              expect.objectContaining({
                name: 'ban',
                type: 'subcommand',
                options: [
                  expect.objectContaining({ name: 'user', type: 'user', required: true }),
                  expect.objectContaining({ name: 'reason', type: 'string', required: false, max_length: 512 }),
                  expect.objectContaining({ name: 'delete_days', type: 'integer', min_value: 0, max_value: 7 })
                ]
              }),
              expect.objectContaining({ name: 'warn', type: 'subcommand' })
            ]
          })
        ]
      }
    ]);
  });

  test('run_command sends the interaction and returns the reply', async () => {
    gateway(...ack, { type: 'MESSAGE_CREATE', channelId: CHANNEL, message: pongReply });
    const result = await tool('run_command').run({ channel_id: CHANNEL, command: '/ping' });
    expect(RestAPI.post).toHaveBeenCalledWith({
      url: '/interactions',
      body: expect.objectContaining({
        type: 2,
        nonce: NONCE,
        session_id: 'f3c0ffee5e551011',
        channel_id: CHANNEL,
        data: expect.objectContaining({ name: 'ping' })
      })
    });
    expect(result).toMatchObject({
      command: '/ping',
      application: { id: APP, name: 'WolfStar Beta' },
      status: 'responded',
      interaction_id: INTERACTION,
      message: { id: pongReply.id, embeds: [{ title: '🏓 Pong!' }], components: [{ type: 'action_row' }] }
    });
  });

  test('run_command returns right away with timeout_ms 0', async () => {
    expect(await tool('run_command').run({ channel_id: CHANNEL, command: 'ping', timeout_ms: 0 })).toMatchObject({ status: 'sent', nonce: NONCE });
  });

  test('run_command validates before anything is sent', async () => {
    await expect(tool('run_command').run({ channel_id: CHANNEL, command: 'mod ban' })).rejects.toThrow('/mod ban is missing required options: user.');
    await expect(tool('run_command').run({ channel_id: CHANNEL, command: 'ping', options: [] })).rejects.toThrow('options must be an object.');
    expect(RestAPI.post).not.toHaveBeenCalled();
  });

  test('run_command passes on a rejected interaction', async () => {
    RestAPI.post.mockRejectedValueOnce({ body: { message: 'Invalid Form Body' } });
    await expect(tool('run_command').run({ channel_id: CHANNEL, command: 'ping' })).rejects.toEqual({ body: { message: 'Invalid Form Body' } });
  });

  test('run_command asks for approval with the full command', async () => {
    state.users = new Map([['200000000000000002', { id: '200000000000000002', username: 'spammer', globalName: null, bot: false }]]);
    expect(
      await tool('run_command').confirm?.({ channel_id: CHANNEL, command: 'mod ban', options: { user: '<@200000000000000002>', reason: 'spam' } })
    ).toBe('Run this command in #general in WolfStar (WolfStar Beta):\n\n/mod ban user:@spammer (200000000000000002) reason:"spam"');
  });
});

describe('components and modals', () => {
  test('click_component presses a button and returns the updated message', async () => {
    rememberMessage(pongReply);
    gateway(...ack, { type: 'MESSAGE_UPDATE', message: { ...pongReply, embeds: [{ title: 'Refreshed' }] } });
    const result = await tool('click_component').run({ channel_id: CHANNEL, message_id: pongReply.id, custom_id: 'ping:refresh' });
    expect(RestAPI.post).toHaveBeenCalledWith({
      url: '/interactions',
      body: {
        type: 3,
        nonce: NONCE,
        guild_id: GUILD,
        channel_id: CHANNEL,
        message_flags: 0,
        message_id: pongReply.id,
        application_id: APP,
        session_id: 'f3c0ffee5e551011',
        data: { component_type: 2, custom_id: 'ping:refresh' }
      }
    });
    expect(result).toMatchObject({ status: 'updated', message: { embeds: [{ title: 'Refreshed' }] } });
  });

  test('click_component picks select values on an ephemeral message and returns the modal it opens', async () => {
    rememberMessage(ephemeralPanel);
    gateway(modalCreate);
    const result = await tool('click_component').run({
      channel_id: CHANNEL,
      message_id: ephemeralPanel.id,
      custom_id: 'settings:lang',
      values: ['Italiano']
    });
    expect(RestAPI.post).toHaveBeenCalledWith({
      url: '/interactions',
      body: expect.objectContaining({ message_flags: 64 | 32768, data: { component_type: 3, custom_id: 'settings:lang', values: ['it'] } })
    });
    expect(result).toMatchObject({ status: 'modal', modal: { id: modalCreate.id, fields: [{ custom_id: 'feedback:subject' }, {}, {}] } });
  });

  test('click_component reads messages it has not seen over REST', async () => {
    RestAPI.get.mockResolvedValueOnce({ body: [pongReply] });
    expect(await tool('click_component').confirm?.({ channel_id: CHANNEL, message_id: pongReply.id, custom_id: 'ping:refresh' })).toBe(
      'Press the "Refresh" button (primary) on a message from WolfStar Beta in #general in WolfStar.'
    );
  });

  test.each([
    [{ custom_id: 'ping:stop' }, 'That component is disabled.'],
    [{ custom_id: 'ping:refresh', values: ['x'] }, 'Buttons take no values. Leave values out.']
  ])('click_component rejects %o', async (extra, message) => {
    rememberMessage(pongReply);
    await expect(tool('click_component').run({ channel_id: CHANNEL, message_id: pongReply.id, ...extra })).rejects.toThrow(message);
  });

  test('submit_modal sends the fields and returns the reply', async () => {
    rememberModal(modalCreate);
    gateway(...ack, { type: 'MESSAGE_CREATE', channelId: CHANNEL, message: { ...ephemeralPanel, interaction_metadata: { id: INTERACTION } } });
    const result = await tool('submit_modal').run({ modal_id: modalCreate.id, values: { 'feedback:subject': 'Bug', 'feedback:area': ['mod'] } });
    expect(RestAPI.post).toHaveBeenCalledWith({
      url: '/interactions',
      body: expect.objectContaining({
        type: 5,
        application_id: APP,
        channel_id: CHANNEL,
        guild_id: GUILD,
        data: expect.objectContaining({ id: modalCreate.id, custom_id: 'feedback:modal' })
      })
    });
    expect(result).toMatchObject({ status: 'responded', message: { ephemeral: true } });
    await expect(tool('submit_modal').run({ modal_id: modalCreate.id, values: {} })).rejects.toThrow('That modal is gone or expired.');
  });

  test('submit_modal asks for approval showing what will be sent', () => {
    rememberModal(modalCreate);
    expect(tool('submit_modal').confirm?.({ modal_id: modalCreate.id, values: { 'feedback:subject': 'Bug', 'feedback:area': ['mod'] } })).toBe(
      'Submit "Send feedback" from WolfStar Beta in #general in WolfStar:\n\nfeedback:subject: Bug\nfeedback:area: mod'
    );
  });

  test('wait_for_messages returns the next message in the channel', async () => {
    const result = tool('wait_for_messages').run({ channel_id: CHANNEL, timeout_ms: 2_000 }) as Promise<{ messages: { id: string }[] }>;
    void FluxDispatcher.dispatch({ type: 'MESSAGE_CREATE', channelId: CHANNEL, message: pongReply });
    expect((await result).messages.map((m) => m.id)).toEqual([pongReply.id]);
  });
});
