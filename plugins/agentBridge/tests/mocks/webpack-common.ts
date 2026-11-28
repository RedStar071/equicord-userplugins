export interface MockChannel {
  id: string;
  name: string;
  type: number;
  guild_id?: string;
  parent_id?: string;
  recipients: string[];
  isPrivate(): boolean;
}

export const channel = (id: string, overrides: Partial<MockChannel> = {}): MockChannel => ({
  id,
  name: 'general',
  type: 0,
  guild_id: '100000000000000001',
  recipients: [],
  isPrivate() {
    return !this.guild_id;
  },
  ...overrides
});

export const state = {
  me: { id: '200000000000000001', username: 'red', globalName: 'Red' },
  channels: new Map<string, MockChannel>(),
  guilds: new Map([['100000000000000001', { id: '100000000000000001', name: 'WolfStar' }]]),
  canSend: true
};

export const ChannelStore = {
  getChannel: (id: string) => state.channels.get(id),
  getSortedPrivateChannels: () => [...state.channels.values()].filter((c) => c.isPrivate())
};

export const GuildStore = {
  getGuild: (id: string) => state.guilds.get(id),
  getGuildsArray: () => [...state.guilds.values()]
};

export const GuildChannelStore = {
  getChannels: (guildId: string) => {
    const channels = [...state.channels.values()].filter((c) => c.guild_id === guildId).map((c) => ({ channel: c, comparator: 0 }));
    return { SELECTABLE: channels.filter((c) => c.channel.type !== 2), VOCAL: channels.filter((c) => c.channel.type === 2) };
  }
};

export const UserStore = {
  getCurrentUser: () => state.me,
  getUser: (id: string) => (id === state.me.id ? { ...state.me, bot: false } : undefined)
};

export const SelectedChannelStore = { getChannelId: vi.fn(() => '300000000000000001') };
export const SelectedGuildStore = { getGuildId: vi.fn(() => '100000000000000001') };
export const PermissionStore = { can: vi.fn(() => state.canSend) };
export const PermissionsBits = { SEND_MESSAGES: 2048n };
export const NavigationRouter = { transitionTo: vi.fn() };

export const RestAPI = {
  get: vi.fn(),
  put: vi.fn(async () => ({ status: 204 })),
  patch: vi.fn(async () => ({ status: 200 })),
  del: vi.fn(async () => ({ status: 204 }))
};

export const Constants = {
  Endpoints: {
    MESSAGES: (channelId: string) => `/channels/${channelId}/messages`,
    MESSAGE: (channelId: string, messageId: string) => `/channels/${channelId}/messages/${messageId}`,
    REACTION: (channelId: string, messageId: string, emoji: string, user: string) =>
      `/channels/${channelId}/messages/${messageId}/reactions/${emoji}/${user}`
  }
};

export const Alerts = { show: vi.fn() };
export const showToast = vi.fn();
