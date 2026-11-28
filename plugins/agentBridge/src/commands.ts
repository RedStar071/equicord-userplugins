/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Application (slash) commands: reads the client's command index, resolves "group sub" paths, checks and converts
// option values, and builds the APPLICATION_COMMAND interaction payload.

import type { Channel } from '@vencord/discord-types';
import { ApplicationCommandIndexStore, ChannelStore, FluxDispatcher, GuildRoleStore, RestAPI, UserStore } from '@webpack/common';

import { type Args, SNOWFLAKE, ToolError } from './args';
import { nextAction } from './flux';

export interface CommandOption {
  type: number;
  name: string;
  description?: string;
  required?: boolean;
  choices?: { name: string; value: string | number }[];
  options?: CommandOption[];
  channel_types?: number[];
  min_value?: number;
  max_value?: number;
  min_length?: number;
  max_length?: number;
  autocomplete?: boolean;
}

/** A command as the API returns it, which is also what the interaction payload carries as `application_command`. */
export interface RawCommand {
  id: string;
  application_id: string;
  version: string;
  name: string;
  description: string;
  type?: number;
  guild_id?: string;
  options?: CommandOption[];
}

export interface Command {
  id: string;
  application_id: string;
  version: string;
  name: string;
  description: string;
  type: number;
  guild_id?: string;
  options: CommandOption[];
  raw: RawCommand;
}

export interface CommandApp {
  id: string;
  name: string;
  bot_id?: string;
  commands: Command[];
}

/** The parts of the client's processed command that this file reads. Bot commands keep the API object in `rootCommand`. */
interface IndexedCommand {
  id: string;
  applicationId?: string;
  untranslatedName?: string;
  untranslatedDescription?: string;
  version?: string;
  type?: number;
  guildId?: string;
  options?: CommandOption[];
  rootCommand?: RawCommand;
}

interface IndexSection {
  descriptor: { id: string; type: number; name: string; botId?: string };
  commands: Record<string, IndexedCommand>;
}

interface IndexState {
  result?: { sections: Record<string, IndexSection> };
}

interface RestIndex {
  applications?: { id: string; name: string; bot_id?: string; bot?: { id: string } }[];
  application_commands?: RawCommand[];
}

export interface ApiOption {
  type: number;
  name: string;
  value?: string | number | boolean;
  options?: ApiOption[];
}

export const OptionTypes = {
  SUB_COMMAND: 1,
  SUB_COMMAND_GROUP: 2,
  STRING: 3,
  INTEGER: 4,
  BOOLEAN: 5,
  USER: 6,
  CHANNEL: 7,
  ROLE: 8,
  MENTIONABLE: 9,
  NUMBER: 10,
  ATTACHMENT: 11
} as const;

const OPTION_TYPE_NAMES: Record<number, string> = {
  1: 'subcommand',
  2: 'subcommand_group',
  3: 'string',
  4: 'integer',
  5: 'boolean',
  6: 'user',
  7: 'channel',
  8: 'role',
  9: 'mentionable',
  10: 'number',
  11: 'attachment'
};

const COMMAND_TYPE_NAMES: Record<number, string> = { 1: 'chat_input', 2: 'user', 3: 'message', 4: 'primary_entry_point' };

const CHAT_INPUT = 1;
const BUILT_IN_SECTION = 0;
const INDEX_TIMEOUT = 5_000;

const isBranch = (o: CommandOption) => o.type === OptionTypes.SUB_COMMAND || o.type === OptionTypes.SUB_COMMAND_GROUP;
const isPlainObject = (value: unknown): value is Args => typeof value === 'object' && value !== null && !Array.isArray(value);

function toCommand(c: IndexedCommand): Command | undefined {
  const raw = c.rootCommand;
  const id = raw?.id ?? /^\d+/.exec(c.id)?.[0];
  const applicationId = raw?.application_id ?? c.applicationId;
  if (!id || !applicationId || !SNOWFLAKE.test(applicationId)) return;
  const command = {
    id,
    application_id: applicationId,
    version: raw?.version ?? c.version ?? '',
    name: raw?.name ?? c.untranslatedName ?? '',
    description: raw?.description ?? c.untranslatedDescription ?? '',
    type: raw?.type ?? c.type ?? CHAT_INPUT,
    guild_id: raw?.guild_id ?? c.guildId,
    options: raw?.options ?? c.options ?? []
  };
  return { ...command, raw: raw ?? command };
}

/** Groups commands by application, dropping client built ins and duplicates (the client lists subcommands as their own entries). */
export function commandsFromSections(sections: IndexSection[]): CommandApp[] {
  const apps = new Map<string, CommandApp>();
  const seen = new Set<string>();
  for (const { descriptor, commands } of sections) {
    if (descriptor.type === BUILT_IN_SECTION) continue;
    for (const entry of Object.values(commands)) {
      const command = toCommand(entry);
      if (!command || seen.has(command.id)) continue;
      seen.add(command.id);
      let app = apps.get(command.application_id);
      if (!app) {
        app = { id: command.application_id, name: descriptor.name, bot_id: descriptor.botId, commands: [] };
        apps.set(app.id, app);
      }
      app.commands.push(command);
    }
  }
  return [...apps.values()];
}

/** Reads the REST command index as client index sections. */
export function restSections(index: RestIndex): IndexSection[] {
  return (index.applications ?? []).map((app) => ({
    descriptor: { id: app.id, type: 1, name: app.name, botId: app.bot_id ?? app.bot?.id },
    commands: Object.fromEntries(
      (index.application_commands ?? []).filter((c) => c.application_id === app.id).map((c) => [c.id, { id: c.id, rootCommand: c }])
    )
  }));
}

const sectionsOf = (state: IndexState | undefined) => (state?.result ? Object.values(state.result.sections) : []);

const contextState = (channel: Channel): IndexState | undefined => ApplicationCommandIndexStore.getContextState({ type: 'channel', channel });

const userSections = () => sectionsOf(ApplicationCommandIndexStore.getUserState());

const fromStore = (channel: Channel) => commandsFromSections([...sectionsOf(contextState(channel)), ...userSections()]);

/**
 * The commands usable in a channel, from the same index the client's command picker reads. When the client has not
 * loaded it yet, asks the client to fetch it, then falls back to the REST index endpoint.
 */
export async function loadCommands(channel: Channel): Promise<CommandApp[]> {
  if (contextState(channel)?.result) return fromStore(channel);

  const fetched = nextAction(['APPLICATION_COMMAND_INDEX_FETCH_SUCCESS', 'APPLICATION_COMMAND_INDEX_FETCH_FAILURE'], INDEX_TIMEOUT);
  await FluxDispatcher.dispatch({
    type: 'APPLICATION_COMMAND_INDEX_FETCH_REQUEST',
    target: channel.guild_id ? { type: 'guild', guildId: channel.guild_id } : { type: 'channel', channelId: channel.id }
  });
  await fetched;
  if (contextState(channel)?.result) return fromStore(channel);

  // The client exposes no endpoint constant for the command index.
  const { body } = await RestAPI.get({
    url: channel.guild_id ? `/guilds/${channel.guild_id}/application-command-index` : `/channels/${channel.id}/application-command-index`
  });
  return commandsFromSections([...restSections(body as RestIndex), ...userSections()]);
}

export function formatOption(o: CommandOption): object {
  return {
    name: o.name,
    type: OPTION_TYPE_NAMES[o.type] ?? o.type,
    description: o.description,
    required: !!o.required,
    choices: o.choices?.map((c) => ({ name: c.name, value: c.value })),
    min_value: o.min_value,
    max_value: o.max_value,
    min_length: o.min_length,
    max_length: o.max_length,
    channel_types: o.channel_types,
    autocomplete: o.autocomplete || undefined,
    options: o.options?.map(formatOption)
  };
}

export function formatCommand(c: Command) {
  return {
    name: c.name,
    id: c.id,
    application_id: c.application_id,
    version: c.version,
    description: c.description,
    type: COMMAND_TYPE_NAMES[c.type] ?? c.type,
    guild_id: c.guild_id ?? null,
    options: c.options.map(formatOption)
  };
}

export function filterApps(apps: CommandApp[], query: string | undefined) {
  if (!query) return apps;
  const q = query.toLowerCase().replace(/^\//, '');
  return apps
    .map((app) =>
      app.name.toLowerCase().includes(q)
        ? app
        : { ...app, commands: app.commands.filter((c) => c.name.includes(q) || c.description.toLowerCase().includes(q)) }
    )
    .filter((app) => app.commands.length > 0);
}

export interface Invocation {
  command: Command;
  app: CommandApp;
  /** Subcommand group and subcommand, outermost first. */
  path: CommandOption[];
  /** The options of the command or subcommand that actually runs. */
  leaf: CommandOption[];
  values: Args;
}

/** Finds the command for "/name", "name sub" or "name group sub", reading nested option objects for subcommands. */
export function resolveInvocation(apps: CommandApp[], input: string, values: Args, applicationId?: string): Invocation {
  const [first = '', ...words] = input.trim().replace(/^\//, '').toLowerCase().split(/\s+/);
  const matches = apps.flatMap((app) =>
    app.commands
      .filter((c) => c.type === CHAT_INPUT && c.name === first && (!applicationId || c.application_id === applicationId))
      .map((command) => ({ app, command }))
  );
  if (matches.length === 0) throw new ToolError(`Unknown command /${first}. Call list_commands to see the commands in this channel.`);
  if (matches.length > 1)
    throw new ToolError(`Several applications have /${first}: ${matches.map((m) => `${m.app.name} (${m.app.id})`).join(', ')}. Pass application_id.`);
  const { app, command } = matches[0];

  const path: CommandOption[] = [];
  let level = command.options;
  let current = values;
  const name = () => `/${[command.name, ...path.map((p) => p.name)].join(' ')}`;
  while (level.some(isBranch)) {
    const keys = Object.keys(current);
    const nested = keys.length === 1 && isPlainObject(current[keys[0]]) ? keys[0] : undefined;
    const word = words.shift() ?? nested;
    const branch = level.find((o) => isBranch(o) && o.name === word);
    if (!branch) {
      const choices = level.filter(isBranch).map((o) => o.name);
      throw new ToolError(`${name()} needs one of these subcommands: ${choices.join(', ')}.`);
    }
    if (nested && word === nested) current = current[nested] as Args;
    path.push(branch);
    level = branch.options ?? [];
  }
  if (words.length > 0) throw new ToolError(`${name()} has no subcommands.`);
  return { command, app, path, leaf: level, values: current };
}

const MENTION = { user: /^<@!?(\d{17,20})>$/, channel: /^<#(\d{17,20})>$/, role: /^<@&(\d{17,20})>$/ };

function mentionId(value: unknown, patterns: RegExp[]) {
  if (typeof value !== 'string') return;
  if (SNOWFLAKE.test(value)) return value;
  for (const pattern of patterns) {
    const id = pattern.exec(value)?.[1];
    if (id) return id;
  }
}

function numeric(value: unknown) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value);
}

/** Checks one option value against its definition and converts it to what the API expects. */
export function convertOption(option: CommandOption, value: unknown): string | number | boolean {
  const fail = (what: string) => new ToolError(`Option ${option.name} must be ${what}.`);
  const choice = (v: string | number) => {
    if (!option.choices?.length) return v;
    const found = option.choices.find((c) => c.value === v || (typeof v === 'string' && c.name.toLowerCase() === v.toLowerCase()));
    if (!found) throw fail(`one of these choices: ${option.choices.map((c) => c.name).join(', ')}`);
    return found.value;
  };
  const range = (n: number) => {
    if ((option.min_value != null && n < option.min_value) || (option.max_value != null && n > option.max_value))
      throw fail(`between ${option.min_value ?? '-∞'} and ${option.max_value ?? '∞'}`);
    return n;
  };

  switch (option.type) {
    case OptionTypes.STRING: {
      if (typeof value !== 'string' && typeof value !== 'number') throw fail('a string');
      const s = String(value);
      if (option.choices?.length) return choice(s);
      if ((option.min_length != null && s.length < option.min_length) || (option.max_length != null && s.length > option.max_length))
        throw fail(`${option.min_length ?? 0} to ${option.max_length ?? 6000} characters long`);
      return s;
    }
    case OptionTypes.INTEGER:
    case OptionTypes.NUMBER: {
      if (option.choices?.length && typeof value === 'string' && numeric(value) == null) return choice(value);
      const n = numeric(value);
      const integer = option.type === OptionTypes.INTEGER;
      if (n == null || !Number.isFinite(n) || (integer && !Number.isSafeInteger(n))) throw fail(integer ? 'an integer' : 'a number');
      return option.choices?.length ? choice(n) : range(n);
    }
    case OptionTypes.BOOLEAN:
      if (typeof value === 'boolean') return value;
      if (value === 'true' || value === 'false') return value === 'true';
      throw fail('true or false');
    case OptionTypes.USER: {
      const id = mentionId(value, [MENTION.user]);
      if (!id) throw fail('a user ID or mention');
      return id;
    }
    case OptionTypes.CHANNEL: {
      const id = mentionId(value, [MENTION.channel]);
      if (!id) throw fail('a channel ID or mention');
      const channel = ChannelStore.getChannel(id);
      if (channel && option.channel_types?.length && !option.channel_types.includes(channel.type))
        throw fail(`a channel of type ${option.channel_types.join(', ')}`);
      return id;
    }
    case OptionTypes.ROLE: {
      const id = mentionId(value, [MENTION.role]);
      if (!id) throw fail('a role ID or mention');
      return id;
    }
    case OptionTypes.MENTIONABLE: {
      const id = mentionId(value, [MENTION.user, MENTION.role]);
      if (!id) throw fail('a user or role ID or mention');
      return id;
    }
    case OptionTypes.ATTACHMENT:
      throw new ToolError(`Option ${option.name} takes a file upload, which run_command does not support.`);
    default:
      throw new ToolError(`Option ${option.name} has a type run_command does not know.`);
  }
}

/** Validates every value and nests the result under the subcommand path, in the order the command declares its options. */
export function buildOptions({ command, path, leaf, values }: Invocation): ApiOption[] {
  const name = `/${[command.name, ...path.map((p) => p.name)].join(' ')}`;
  const unknown = Object.keys(values).filter((key) => !leaf.some((o) => o.name === key));
  if (unknown.length > 0) {
    const known = leaf.map((o) => o.name);
    throw new ToolError(
      `${name} has no option ${unknown.join(', ')}. ${known.length ? `Its options are ${known.join(', ')}.` : 'It takes no options.'}`
    );
  }
  const missing = leaf.filter((o) => o.required && values[o.name] == null).map((o) => o.name);
  if (missing.length > 0) throw new ToolError(`${name} is missing required options: ${missing.join(', ')}.`);

  let options: ApiOption[] = leaf
    .filter((o) => values[o.name] != null)
    .map((o) => ({ type: o.type, name: o.name, value: convertOption(o, values[o.name]) }));
  for (const branch of [...path].reverse()) options = [{ type: branch.type, name: branch.name, options }];
  return options;
}

export function commandPayload(invocation: Invocation, options: ApiOption[], channel: Channel, sessionId: string, nonce: string) {
  const { command } = invocation;
  return {
    type: 2,
    application_id: command.application_id,
    ...(channel.guild_id && { guild_id: channel.guild_id }),
    channel_id: channel.id,
    session_id: sessionId,
    nonce,
    data: {
      version: command.version,
      id: command.id,
      name: command.name,
      type: command.type,
      options,
      application_command: command.raw,
      attachments: [],
      ...(command.guild_id && { guild_id: command.guild_id })
    }
  };
}

function displayValue(option: CommandOption, value: string | number | boolean, guildId: string | undefined) {
  const user = (id: string) => {
    const found = UserStore.getUser(id);
    return found ? `@${found.username}` : undefined;
  };
  const role = (id: string) => {
    const found = guildId ? GuildRoleStore.getRole(guildId, id) : undefined;
    return found ? `@${found.name}` : undefined;
  };
  const id = String(value);
  switch (option.type) {
    case OptionTypes.STRING:
      return JSON.stringify(value);
    case OptionTypes.USER:
      return `${user(id) ?? 'user'} (${id})`;
    case OptionTypes.ROLE:
      return `${role(id) ?? 'role'} (${id})`;
    case OptionTypes.MENTIONABLE:
      return `${user(id) ?? role(id) ?? 'mention'} (${id})`;
    case OptionTypes.CHANNEL: {
      const channel = ChannelStore.getChannel(id);
      return `${channel ? `#${channel.name}` : 'channel'} (${id})`;
    }
    default:
      return String(value);
  }
}

/** The full command line for the approval prompt, like `/mod ban user:@x (id) reason:"spam"`. */
export function describeInvocation(invocation: Invocation, options: ApiOption[], guildId: string | undefined) {
  let leafOptions = options;
  while (leafOptions[0]?.options) leafOptions = leafOptions[0].options;
  const parts = leafOptions.map((o) => {
    const definition = invocation.leaf.find((d) => d.name === o.name);
    return `${o.name}:${definition && o.value != null ? displayValue(definition, o.value, guildId) : String(o.value)}`;
  });
  return [commandPath(invocation), ...parts].join(' ');
}

export const commandPath = (invocation: Invocation) => `/${[invocation.command.name, ...invocation.path.map((p) => p.name)].join(' ')}`;

/** What the log may say about an invocation: the command path and option names, never the values. */
export function logInvocation(invocation: Invocation) {
  const name = commandPath(invocation);
  const keys = Object.keys(invocation.values);
  return keys.length > 0 ? `${name} with options ${keys.join(', ')}` : name;
}
