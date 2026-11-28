import { channel, FluxDispatcher, RestAPI, resetFlux, state } from '@webpack/common';

import { ToolError } from '../src/args';
import {
  buildOptions,
  type CommandApp,
  commandPayload,
  commandsFromSections,
  convertOption,
  type CommandOption,
  describeInvocation,
  filterApps,
  loadCommands,
  logInvocation,
  resolveInvocation,
  restSections
} from '../src/commands';
import { APP, CHANNEL, commandIndex, GUILD, mod, NONCE, ping, roll, settings } from './fixtures';

const apps = () => commandsFromSections(Object.values(commandIndex.result.sections));
const run = (input: string, values: Record<string, unknown> = {}, list: CommandApp[] = apps()) => {
  const invocation = resolveInvocation(list, input, values);
  return { invocation, options: buildOptions(invocation) };
};

beforeEach(() => {
  resetFlux();
  state.commandIndex = {};
  state.channels = new Map([
    [CHANNEL, channel(CHANNEL)],
    ['300000000000000009', channel('300000000000000009', { name: 'voice', type: 2 })]
  ]);
  state.users = new Map([['200000000000000002', { id: '200000000000000002', username: 'spammer', globalName: null, bot: false }]]);
  state.roles = new Map([['600000000000000001', { id: '600000000000000001', name: 'Mods' }]]);
  vi.clearAllMocks();
});

describe('command index', () => {
  test('groups bot commands by application, without built ins or subcommand duplicates', () => {
    expect(apps()).toEqual([
      {
        id: APP,
        name: 'WolfStar Beta',
        bot_id: APP,
        commands: [ping, mod, settings, roll].map((c) => expect.objectContaining({ id: c.id, name: c.name, version: c.version, raw: c }))
      }
    ]);
  });

  test('reads the REST index the same way', () => {
    const fromRest = commandsFromSections(
      restSections({ applications: [{ id: APP, name: 'WolfStar Beta', bot: { id: APP } }], application_commands: [ping, mod] })
    );
    expect(fromRest[0].commands.map((c) => c.name)).toEqual(['ping', 'mod']);
  });

  test('filters by command name, description or application', () => {
    expect(filterApps(apps(), '/ro')[0].commands.map((c) => c.name)).toEqual(['roll']);
    expect(filterApps(apps(), 'latency')[0].commands.map((c) => c.name)).toEqual(['ping']);
    expect(filterApps(apps(), 'wolfstar')[0].commands).toHaveLength(4);
    expect(filterApps(apps(), 'nothing')).toEqual([]);
  });

  test('uses the client index when it is loaded', async () => {
    state.commandIndex = { context: commandIndex };
    expect((await loadCommands(channel(CHANNEL) as never))[0].commands).toHaveLength(4);
    expect(RestAPI.get).not.toHaveBeenCalled();
  });

  test('asks the client to fetch the index, then reads it', async () => {
    FluxDispatcher.subscribe('APPLICATION_COMMAND_INDEX_FETCH_REQUEST', () => {
      state.commandIndex = { context: commandIndex };
      void FluxDispatcher.dispatch({ type: 'APPLICATION_COMMAND_INDEX_FETCH_SUCCESS' });
    });
    const result = await loadCommands(channel(CHANNEL) as never);
    expect(FluxDispatcher.dispatch).toHaveBeenCalledWith({
      type: 'APPLICATION_COMMAND_INDEX_FETCH_REQUEST',
      target: { type: 'guild', guildId: GUILD }
    });
    expect(result[0].commands).toHaveLength(4);
  });

  test('falls back to the REST index when the client fetch fails', async () => {
    FluxDispatcher.subscribe(
      'APPLICATION_COMMAND_INDEX_FETCH_REQUEST',
      () => void FluxDispatcher.dispatch({ type: 'APPLICATION_COMMAND_INDEX_FETCH_FAILURE' })
    );
    RestAPI.get.mockResolvedValueOnce({ body: { applications: [{ id: APP, name: 'WolfStar Beta' }], application_commands: [ping] } });
    const result = await loadCommands(channel(CHANNEL) as never);
    expect(RestAPI.get).toHaveBeenCalledWith({ url: `/guilds/${GUILD}/application-command-index` });
    expect(result[0].commands.map((c) => c.name)).toEqual(['ping']);
  });
});

describe('command paths', () => {
  test.each([
    ['/mod ban', { user: '200000000000000002' }],
    ['MOD   ban', { user: '200000000000000002' }],
    ['mod', { ban: { user: '200000000000000002' } }]
  ])('resolves %s to the ban subcommand', (input, values) => {
    expect(run(input, values).options).toEqual([{ type: 1, name: 'ban', options: [{ type: 6, name: 'user', value: '200000000000000002' }] }]);
  });

  test('nests a subcommand inside its group', () => {
    expect(run('settings logs channel', { channel: '<#300000000000000001>' }).options).toEqual([
      { type: 2, name: 'logs', options: [{ type: 1, name: 'channel', options: [{ type: 7, name: 'channel', value: CHANNEL }] }] }
    ]);
  });

  test.each([
    ['nope', 'Unknown command /nope. Call list_commands to see the commands in this channel.'],
    ['mod', '/mod needs one of these subcommands: ban, warn.'],
    ['mod kick', '/mod needs one of these subcommands: ban, warn.'],
    ['settings logs', '/settings logs needs one of these subcommands: channel.'],
    ['ping extra', '/ping has no subcommands.']
  ])('rejects %s', (input, message) => {
    expect(() => resolveInvocation(apps(), input, {})).toThrow(new ToolError(message));
  });

  test('asks for application_id when two bots share a command name', () => {
    const other = {
      ...apps()[0],
      id: '1300000000000000002',
      name: 'Other Bot',
      commands: [{ ...apps()[0].commands[0], application_id: '1300000000000000002' }]
    };
    const both = [...apps(), other];
    expect(() => resolveInvocation(both, 'ping', {})).toThrow(
      'Several applications have /ping: WolfStar Beta (1300000000000000001), Other Bot (1300000000000000002). Pass application_id.'
    );
    expect(resolveInvocation(both, 'ping', {}, '1300000000000000002').app.name).toBe('Other Bot');
  });
});

describe('option values', () => {
  const option = (type: number, extra: Partial<CommandOption> = {}): CommandOption => ({ type, name: 'opt', ...extra });

  test.each([
    [option(3), 'hello', 'hello'],
    [option(3), 42, '42'],
    [option(4), '7', 7],
    [option(4), -3, -3],
    [option(10), '2.5', 2.5],
    [option(5), 'false', false],
    [option(5), true, true],
    [option(6), '<@!200000000000000002>', '200000000000000002'],
    [option(6), '200000000000000002', '200000000000000002'],
    [option(8), '<@&600000000000000001>', '600000000000000001'],
    [option(9), '<@&600000000000000001>', '600000000000000001'],
    [option(9), '<@200000000000000002>', '200000000000000002'],
    [option(3, { choices: [{ name: 'English', value: 'en-US' }] }), 'english', 'en-US'],
    [option(4, { choices: [{ name: 'Three', value: 3 }] }), 'Three', 3],
    [option(4, { choices: [{ name: 'Three', value: 3 }] }), '3', 3]
  ])('converts %o with %o', (definition, value, expected) => {
    expect(convertOption(definition, value)).toBe(expected);
  });

  test.each([
    [option(3), {}, 'Option opt must be a string.'],
    [option(3, { max_length: 3 }), 'long', 'Option opt must be 0 to 3 characters long.'],
    [option(4), '1.5', 'Option opt must be an integer.'],
    [option(4, { min_value: 0, max_value: 7 }), 8, 'Option opt must be between 0 and 7.'],
    [option(10), 'abc', 'Option opt must be a number.'],
    [option(5), 'yes', 'Option opt must be true or false.'],
    [option(6), '@spammer', 'Option opt must be a user ID or mention.'],
    [option(7, { channel_types: [0] }), '300000000000000009', 'Option opt must be a channel of type 0.'],
    [option(3, { choices: [{ name: 'English', value: 'en-US' }] }), 'fr', 'Option opt must be one of these choices: English.'],
    [option(11), 'x', 'Option opt takes a file upload, which run_command does not support.']
  ])('rejects %o with %o', (definition, value, message) => {
    expect(() => convertOption(definition, value)).toThrow(new ToolError(message));
  });

  test('lists missing required options and unknown names', () => {
    expect(() => run('mod ban', { reason: 'spam' })).toThrow('/mod ban is missing required options: user.');
    expect(() => run('mod ban', { user: '200000000000000002', why: 'spam' })).toThrow(
      '/mod ban has no option why. Its options are user, reason, delete_days.'
    );
    expect(() => run('ping', { x: 1 })).toThrow('/ping has no option x. It takes no options.');
  });

  test('keeps the order the command declares', () => {
    const { options } = run('roll', { role: '600000000000000001', sides: 20 });
    expect(options.map((o) => o.name)).toEqual(['sides', 'role']);
  });
});

describe('interaction payload', () => {
  test('carries the command, its version, the session and the nonce', () => {
    const { invocation, options } = run('mod ban', { user: '200000000000000002', delete_days: 1 });
    expect(commandPayload(invocation, options, channel(CHANNEL) as never, 'f3c0ffee5e551011', NONCE)).toEqual({
      type: 2,
      application_id: APP,
      guild_id: GUILD,
      channel_id: CHANNEL,
      session_id: 'f3c0ffee5e551011',
      nonce: NONCE,
      data: {
        version: mod.version,
        id: mod.id,
        name: 'mod',
        type: 1,
        options: [
          {
            type: 1,
            name: 'ban',
            options: [
              { type: 6, name: 'user', value: '200000000000000002' },
              { type: 4, name: 'delete_days', value: 1 }
            ]
          }
        ],
        application_command: mod,
        attachments: []
      }
    });
  });

  test('leaves guild_id out in DMs', () => {
    const { invocation, options } = run('ping');
    expect(commandPayload(invocation, options, channel('300000000000000002', { guild_id: undefined }) as never, 's', NONCE)).not.toHaveProperty(
      'guild_id'
    );
  });
});

describe('summaries', () => {
  test('show the full command line with readable names for the approval prompt', () => {
    const { invocation, options } = run('mod ban', { user: '200000000000000002', reason: 'spam "links"', delete_days: 7 });
    expect(describeInvocation(invocation, options, GUILD)).toBe(
      '/mod ban user:@spammer (200000000000000002) reason:"spam \\"links\\"" delete_days:7'
    );
  });

  test('name channels and roles', () => {
    const roles = run('roll', { role: '600000000000000001', public: true });
    expect(describeInvocation(roles.invocation, roles.options, GUILD)).toBe('/roll public:true role:@Mods (600000000000000001)');
    const logs = run('settings logs channel', { channel: CHANNEL });
    expect(describeInvocation(logs.invocation, logs.options, GUILD)).toBe(`/settings logs channel channel:#general (${CHANNEL})`);
  });

  test('for the log carry option names but no values', () => {
    const { invocation } = run('mod ban', { user: '200000000000000002', reason: 'secret reason' });
    const line = logInvocation(invocation);
    expect(line).toBe('/mod ban with options user, reason');
    expect(line).not.toContain('secret');
  });
});
