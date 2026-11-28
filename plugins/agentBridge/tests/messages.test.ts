import { compareIds, formatMessage, forgetMessages, receivedMessages, rememberMessage } from '../src/messages';
import { APP, CHANNEL, ephemeralPanel, INTERACTION, ME, pongReply, thinking } from './fixtures';

afterEach(() => forgetMessages());

describe('formatMessage', () => {
  test('returns bot embeds in full', () => {
    expect(formatMessage(pongReply).embeds).toEqual([
      {
        type: 'rich',
        title: '🏓 Pong!',
        description: 'Gateway latency: **42ms**',
        url: undefined,
        color: 5793266,
        timestamp: '2026-11-28T14:00:01.000Z',
        author: { name: 'WolfStar Beta', url: undefined, icon_url: 'https://cdn.example/bot.png' },
        fields: [
          { name: 'Shard', value: '0', inline: true },
          { name: 'Uptime', value: '3 days', inline: false }
        ],
        footer: { text: 'Requested by red', icon_url: 'https://cdn.example/red.png' },
        image: undefined,
        thumbnail: 'https://cdn.example/thumb.png',
        video: undefined,
        provider: undefined
      }
    ]);
  });

  test('returns buttons with their style, custom_id, url and disabled state', () => {
    expect(formatMessage(pongReply).components).toEqual([
      {
        type: 'action_row',
        components: [
          { type: 'button', style: 'primary', label: 'Refresh', emoji: '🔄', custom_id: 'ping:refresh', disabled: false },
          { type: 'button', style: 'link', label: 'Status page', url: 'https://status.example', disabled: false },
          { type: 'button', style: 'danger', label: 'Stop', custom_id: 'ping:stop', disabled: true }
        ]
      }
    ]);
  });

  test('returns who ran which command and the application', () => {
    expect(formatMessage(pongReply)).toMatchObject({
      application_id: APP,
      ephemeral: false,
      loading: false,
      interaction: { id: INTERACTION, type: 2, name: 'ping', user: { id: ME, username: 'red' } },
      author: { id: APP, username: 'WolfStar Beta', bot: true }
    });
  });

  test('flags ephemeral replies and walks Components V2 layouts', () => {
    const message = formatMessage(ephemeralPanel);
    expect(message).toMatchObject({ flags: 64 | 32768, ephemeral: true });
    expect(message.components).toEqual([
      {
        type: 'container',
        accent_color: 16711680,
        components: [
          { type: 'text_display', content: '## Settings' },
          { type: 'separator', divider: true, spacing: 1 },
          {
            type: 'section',
            components: [{ type: 'text_display', content: 'Logs are off.' }],
            accessory: { type: 'button', style: 'success', label: 'Turn on', custom_id: 'settings:logs:on', disabled: false }
          },
          {
            type: 'action_row',
            components: [
              {
                type: 'string_select',
                custom_id: 'settings:lang',
                placeholder: 'Pick a language',
                min_values: 1,
                max_values: 1,
                disabled: false,
                options: [
                  { label: 'English', value: 'en-US', default: true },
                  { label: 'Italiano', value: 'it', emoji: 'flag_it:500000000000000002', default: false }
                ]
              }
            ]
          },
          { type: 'media_gallery', items: [{ url: 'https://cdn.example/banner.png', description: 'Banner' }] }
        ]
      }
    ]);
  });

  test('marks the deferred placeholder as loading', () => {
    expect(formatMessage(thinking)).toMatchObject({ loading: true, content: '' });
  });

  test('reads a partial update without failing', () => {
    expect(formatMessage({ id: '400000000000000001', channel_id: CHANNEL, content: 'edited' })).toMatchObject({
      author: null,
      content: 'edited',
      embeds: [],
      components: [],
      interaction: null,
      ephemeral: false
    });
  });
});

describe('received messages', () => {
  test('merges an update into the message it edits', () => {
    rememberMessage(thinking);
    const merged = rememberMessage({ id: thinking.id, channel_id: CHANNEL, flags: 0, content: 'Done' });
    expect(merged).toMatchObject({ author: { id: APP }, content: 'Done', flags: 0 });
    expect(receivedMessages(CHANNEL)).toHaveLength(1);
  });

  test('keeps only the newest 50 messages of a channel', () => {
    for (let i = 0; i < 60; i++) rememberMessage({ id: `4000000000000001${String(i).padStart(2, '0')}`, channel_id: CHANNEL });
    const ids = receivedMessages(CHANNEL).map((m) => m.id);
    expect(ids).toHaveLength(50);
    expect(ids[0]).toBe('400000000000000110');
  });
});

test.each([
  ['99999999999999999', '100000000000000000', -1],
  ['400000000000000002', '400000000000000001', 1],
  ['400000000000000001', '400000000000000001', 0]
])('compareIds orders %s and %s as numbers', (a, b, sign) => {
  expect(Math.sign(compareIds(a, b))).toBe(sign);
});
