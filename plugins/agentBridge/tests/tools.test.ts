import { sendMessage } from '@utils/discord';
import { channel, NavigationRouter, RestAPI, state } from '@webpack/common';

import { ToolError, tools } from '../src/tools';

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
  embeds: [{}],
  message_reference: { message_id: '400000000000000000' },
  reactions: [
    { emoji: { id: null, name: '🔥' }, count: 2, me: true },
    { emoji: { id: '500000000000000001', name: 'wolf' }, count: 1, me: false }
  ]
});

beforeEach(() => {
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
          author: { id: state.me.id, username: 'red', display_name: 'Red', bot: false },
          content: 'hello',
          timestamp: '2026-11-28T14:00:00.000Z',
          edited: false,
          reply_to: '400000000000000000',
          attachments: [{ filename: 'a.png', url: 'https://cdn.example/a.png' }],
          embeds: 1,
          reactions: [
            { emoji: '🔥', count: 2, me: true },
            { emoji: 'wolf:500000000000000001', count: 1, me: false }
          ]
        }
      ]
    });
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
