// Shapes taken from the Discord API and the client's command index, for a test bot like "WolfStar Beta".

export const GUILD = '100000000000000001';
export const CHANNEL = '300000000000000001';
export const ME = '200000000000000001';
export const APP = '1300000000000000001';
export const NONCE = '1310000000000000001';
export const INTERACTION = '1310000000000000100';

const raw = (id: string, name: string, description: string, options: object[] = []) => ({
  id,
  application_id: APP,
  version: `${id.slice(0, -2)}99`,
  default_member_permissions: null,
  type: 1,
  name,
  description,
  options,
  dm_permission: true,
  contexts: [0, 1, 2],
  integration_types: [0]
});

export const ping = raw('1310000000000000010', 'ping', 'Checks the latency.');

export const mod = raw('1310000000000000011', 'mod', 'Moderation tools.', [
  {
    type: 1,
    name: 'ban',
    description: 'Bans a member.',
    options: [
      { type: 6, name: 'user', description: 'Who to ban.', required: true },
      { type: 3, name: 'reason', description: 'Why.', max_length: 512 },
      { type: 4, name: 'delete_days', description: 'Days of messages to delete.', min_value: 0, max_value: 7 }
    ]
  },
  { type: 1, name: 'warn', description: 'Warns a member.', options: [{ type: 6, name: 'user', description: 'Who.', required: true }] }
]);

export const settings = raw('1310000000000000012', 'settings', 'Server settings.', [
  {
    type: 2,
    name: 'logs',
    description: 'Log settings.',
    options: [
      {
        type: 1,
        name: 'channel',
        description: 'Sets the log channel.',
        options: [{ type: 7, name: 'channel', description: 'Log channel.', required: true, channel_types: [0] }]
      }
    ]
  },
  {
    type: 1,
    name: 'language',
    description: 'Sets the language.',
    options: [
      {
        type: 3,
        name: 'lang',
        description: 'Language.',
        required: true,
        choices: [
          { name: 'English', value: 'en-US' },
          { name: 'Italiano', value: 'it' }
        ]
      }
    ]
  }
]);

export const roll = raw('1310000000000000013', 'roll', 'Rolls a die.', [
  { type: 10, name: 'sides', description: 'Sides.', min_value: 2, max_value: 1000 },
  { type: 5, name: 'public', description: 'Show everyone.' },
  { type: 9, name: 'target', description: 'Who it is for.' },
  { type: 8, name: 'role', description: 'Role to ping.' },
  { type: 11, name: 'image', description: 'A picture.' }
]);

const processed = (command: ReturnType<typeof raw>, id = command.id, name = command.name) => ({
  id,
  untranslatedName: name,
  untranslatedDescription: command.description,
  displayName: name,
  displayDescription: command.description,
  applicationId: APP,
  version: command.version,
  type: 1,
  inputType: 3,
  options: command.options,
  rootCommand: command
});

/** The client's index state for a channel: one bot section with subcommands listed as their own entries, plus built ins. */
export const commandIndex = {
  serverVersion: Symbol('server'),
  fetchState: { fetching: false },
  result: {
    version: Symbol('result'),
    sectionIdsByBotId: { [APP]: APP },
    sections: {
      '-1': {
        descriptor: { id: '-1', type: 0, name: 'Built-In' },
        commands: { '-1': { id: '-1', untranslatedName: 'shrug', applicationId: '-1', type: 1, options: [] } }
      },
      [APP]: {
        descriptor: { id: APP, type: 1, name: 'WolfStar Beta', botId: APP },
        commands: {
          [ping.id]: processed(ping),
          [mod.id]: processed(mod),
          [`${mod.id}\u0000ban`]: processed(mod, `${mod.id}\u0000ban`, 'mod ban'),
          [settings.id]: processed(settings),
          [roll.id]: processed(roll)
        }
      }
    }
  }
};

const bot = { id: APP, username: 'WolfStar Beta', global_name: null, bot: true, discriminator: '0000', avatar: null };
const me = { id: ME, username: 'red', global_name: 'Red' };

/** A slash command reply: an embed and a row of buttons, with no text content. */
export const pongReply = {
  id: '400000000000000050',
  channel_id: CHANNEL,
  type: 20,
  content: '',
  timestamp: '2026-11-28T14:00:01.000Z',
  edited_timestamp: null,
  author: bot,
  attachments: [],
  embeds: [
    {
      type: 'rich',
      title: '🏓 Pong!',
      description: 'Gateway latency: **42ms**',
      color: 5793266,
      timestamp: '2026-11-28T14:00:01.000Z',
      author: { name: 'WolfStar Beta', icon_url: 'https://cdn.example/bot.png', proxy_icon_url: 'https://media.example/bot.png' },
      fields: [
        { name: 'Shard', value: '0', inline: true },
        { name: 'Uptime', value: '3 days' }
      ],
      footer: { text: 'Requested by red', icon_url: 'https://cdn.example/red.png' },
      thumbnail: { url: 'https://cdn.example/thumb.png', proxy_url: 'https://media.example/thumb.png', width: 128, height: 128 },
      content_scan_version: 2
    }
  ],
  components: [
    {
      type: 1,
      id: 1,
      components: [
        { type: 2, id: 2, style: 1, label: 'Refresh', custom_id: 'ping:refresh', emoji: { name: '🔄' } },
        { type: 2, id: 3, style: 5, label: 'Status page', url: 'https://status.example' },
        { type: 2, id: 4, style: 4, label: 'Stop', custom_id: 'ping:stop', disabled: true }
      ]
    }
  ],
  flags: 0,
  application_id: APP,
  webhook_id: APP,
  interaction_metadata: { id: INTERACTION, type: 2, name: 'ping', command_type: 1, user: me, authorizing_integration_owners: { '0': GUILD } },
  interaction: { id: INTERACTION, type: 2, name: 'ping', user: me }
};

/** An ephemeral Components V2 reply: a container with text, a section with a button, a select menu and a gallery. */
export const ephemeralPanel = {
  id: '400000000000000060',
  channel_id: CHANNEL,
  type: 20,
  content: '',
  timestamp: '2026-11-28T14:00:02.000Z',
  edited_timestamp: null,
  author: bot,
  attachments: [],
  embeds: [],
  components: [
    {
      type: 17,
      id: 1,
      accent_color: 16711680,
      components: [
        { type: 10, id: 2, content: '## Settings' },
        { type: 14, id: 3, divider: true, spacing: 1 },
        {
          type: 9,
          id: 4,
          components: [{ type: 10, id: 5, content: 'Logs are off.' }],
          accessory: { type: 2, id: 6, style: 3, label: 'Turn on', custom_id: 'settings:logs:on' }
        },
        {
          type: 1,
          id: 7,
          components: [
            {
              type: 3,
              id: 8,
              custom_id: 'settings:lang',
              placeholder: 'Pick a language',
              min_values: 1,
              max_values: 1,
              options: [
                { label: 'English', value: 'en-US', default: true },
                { label: 'Italiano', value: 'it', emoji: { id: '500000000000000002', name: 'flag_it' } }
              ]
            }
          ]
        },
        { type: 12, id: 9, items: [{ media: { url: 'https://cdn.example/banner.png' }, description: 'Banner' }] }
      ]
    }
  ],
  flags: 64 | 32768,
  application_id: APP,
  webhook_id: APP,
  interaction_metadata: { id: INTERACTION, type: 2, name: 'settings', user: me }
};

/** The placeholder Discord posts for a deferred reply ("WolfStar Beta is thinking..."). */
export const thinking = {
  ...pongReply,
  id: '400000000000000070',
  embeds: [],
  components: [],
  flags: 128
};

export const modalCreate = {
  type: 'INTERACTION_MODAL_CREATE',
  id: '1310000000000000200',
  nonce: NONCE,
  channel_id: CHANNEL,
  custom_id: 'feedback:modal',
  title: 'Send feedback',
  application: { id: APP, name: 'WolfStar Beta', icon: null, bot_id: APP },
  components: [
    { type: 1, components: [{ type: 4, custom_id: 'feedback:subject', label: 'Subject', style: 1, min_length: 3, max_length: 100, required: true }] },
    { type: 18, label: 'Details', description: 'What happened?', component: { type: 4, custom_id: 'feedback:details', style: 2, required: false } },
    {
      type: 18,
      label: 'Area',
      component: {
        type: 3,
        custom_id: 'feedback:area',
        options: [
          { label: 'Moderation', value: 'mod' },
          { label: 'Music', value: 'music' }
        ]
      }
    },
    { type: 10, content: 'Thanks for helping!' }
  ]
};
