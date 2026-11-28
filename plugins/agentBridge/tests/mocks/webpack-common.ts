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
  users: new Map<string, { id: string; username: string; globalName: string | null; bot: boolean }>(),
  roles: new Map<string, { id: string; name: string }>(),
  commandIndex: {} as { context?: object; user?: object },
  canSend: true
};

type Listener = (action: { type: string; [key: string]: unknown }) => void;
const listeners = new Map<string, Set<Listener>>();

/** A dispatcher that calls subscribers synchronously, like Discord's. */
export const FluxDispatcher = {
  subscribe: vi.fn((type: string, fn: Listener) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)?.add(fn);
  }),
  unsubscribe: vi.fn((type: string, fn: Listener) => void listeners.get(type)?.delete(fn)),
  dispatch: vi.fn(async (action: { type: string; [key: string]: unknown }) => {
    for (const fn of listeners.get(action.type) ?? []) fn(action);
  })
};

export const subscriberCount = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
export const resetFlux = () => listeners.clear();

export const ApplicationCommandIndexStore = {
  getContextState: vi.fn((_context: object) => state.commandIndex.context),
  getUserState: vi.fn(() => state.commandIndex.user)
};
export const AuthenticationStore = { getSessionId: () => 'f3c0ffee5e551011' };
export const SnowflakeUtils = { fromTimestamp: vi.fn((_time: number) => '1310000000000000001') };
export const GuildRoleStore = { getRole: (_guildId: string, id: string) => state.roles.get(id) };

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
  getUser: (id: string) => (id === state.me.id ? { ...state.me, bot: false } : state.users.get(id))
};

export const SelectedChannelStore = { getChannelId: vi.fn(() => '300000000000000001') };
export const SelectedGuildStore = { getGuildId: vi.fn(() => '100000000000000001') };
export const PermissionStore = { can: vi.fn(() => state.canSend) };
export const PermissionsBits = { SEND_MESSAGES: 2048n };
export const NavigationRouter = { transitionTo: vi.fn() };

export const RestAPI = {
  get: vi.fn(),
  post: vi.fn(async (_request: { url: string; body: object }) => ({ status: 204 })),
  put: vi.fn(async () => ({ status: 204 })),
  patch: vi.fn(async () => ({ status: 200 })),
  del: vi.fn(async () => ({ status: 204 }))
};

export const Constants = {
  Endpoints: {
    INTERACTIONS: '/interactions',
    MESSAGES: (channelId: string) => `/channels/${channelId}/messages`,
    MESSAGE: (channelId: string, messageId: string) => `/channels/${channelId}/messages/${messageId}`,
    REACTION: (channelId: string, messageId: string, emoji: string, user: string) =>
      `/channels/${channelId}/messages/${messageId}/reactions/${emoji}/${user}`
  }
};

export const Alerts = { show: vi.fn() };
export const showToast = vi.fn();
