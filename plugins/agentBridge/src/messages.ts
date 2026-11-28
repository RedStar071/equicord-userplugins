/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Turns raw Discord API messages into what agents read, and remembers the messages the client receives so
// ephemeral replies, which the REST history never returns, can be read and waited for.

export interface RawUser {
  id: string;
  username: string;
  global_name?: string | null;
  bot?: boolean;
}

interface RawEmoji {
  id?: string | null;
  name?: string | null;
}

interface RawMedia {
  url?: string;
}

export interface RawEmbed {
  type?: string;
  title?: string;
  description?: string;
  url?: string;
  color?: number;
  timestamp?: string;
  author?: { name?: string; url?: string; icon_url?: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text?: string; icon_url?: string };
  image?: RawMedia;
  thumbnail?: RawMedia;
  video?: RawMedia;
  provider?: { name?: string; url?: string };
}

export interface RawSelectOption {
  label: string;
  value: string;
  description?: string;
  emoji?: RawEmoji;
  default?: boolean;
}

export interface RawComponent {
  type: number;
  id?: number;
  custom_id?: string;
  style?: number;
  label?: string;
  url?: string;
  disabled?: boolean;
  emoji?: RawEmoji;
  sku_id?: string;
  placeholder?: string;
  min_values?: number;
  max_values?: number;
  options?: RawSelectOption[];
  channel_types?: number[];
  required?: boolean;
  min_length?: number;
  max_length?: number;
  value?: string;
  description?: string;
  content?: string;
  components?: RawComponent[];
  component?: RawComponent;
  accessory?: RawComponent;
  media?: RawMedia;
  file?: RawMedia;
  items?: { media?: RawMedia; description?: string }[];
  spoiler?: boolean;
  divider?: boolean;
  spacing?: number;
  accent_color?: number | null;
}

interface RawInteraction {
  id?: string;
  type?: number;
  name?: string;
  command_type?: number;
  user?: RawUser;
}

export interface RawMessage {
  id: string;
  channel_id: string;
  content?: string;
  timestamp?: string;
  edited_timestamp?: string | null;
  author?: RawUser;
  attachments?: { url: string; filename: string; content_type?: string }[];
  embeds?: RawEmbed[];
  components?: RawComponent[];
  flags?: number;
  nonce?: string | number | null;
  application_id?: string;
  webhook_id?: string;
  interaction?: RawInteraction;
  interaction_metadata?: RawInteraction;
  message_reference?: { message_id?: string };
  reactions?: { emoji: { id: string | null; name: string }; count: number; me: boolean }[];
}

export const MessageFlags = { EPHEMERAL: 1 << 6, LOADING: 1 << 7 } as const;

const COMPONENT_TYPES: Record<number, string> = {
  1: 'action_row',
  2: 'button',
  3: 'string_select',
  4: 'text_input',
  5: 'user_select',
  6: 'role_select',
  7: 'mentionable_select',
  8: 'channel_select',
  9: 'section',
  10: 'text_display',
  11: 'thumbnail',
  12: 'media_gallery',
  13: 'file',
  14: 'separator',
  17: 'container',
  18: 'label',
  19: 'file_upload'
};

const BUTTON_STYLES: Record<number, string> = { 1: 'primary', 2: 'secondary', 3: 'success', 4: 'danger', 5: 'link', 6: 'premium' };

export const componentTypeName = (type: number) => COMPONENT_TYPES[type] ?? `unknown_${type}`;
export const isSelect = (type: number) => type === 3 || (type >= 5 && type <= 8);

export const emojiText = (emoji: RawEmoji | undefined) => (emoji?.id ? `${emoji.name ?? ''}:${emoji.id}` : (emoji?.name ?? undefined));

export function formatEmbed(e: RawEmbed) {
  return {
    type: e.type,
    title: e.title,
    description: e.description,
    url: e.url,
    color: e.color,
    timestamp: e.timestamp,
    author: e.author?.name ? { name: e.author.name, url: e.author.url, icon_url: e.author.icon_url } : undefined,
    fields: e.fields?.map((f) => ({ name: f.name, value: f.value, inline: !!f.inline })) ?? [],
    footer: e.footer?.text ? { text: e.footer.text, icon_url: e.footer.icon_url } : undefined,
    image: e.image?.url,
    thumbnail: e.thumbnail?.url,
    video: e.video?.url,
    provider: e.provider?.name
  };
}

export interface FormattedComponent {
  type: string;
  [key: string]: unknown;
}

export function formatComponent(c: RawComponent): FormattedComponent {
  const type = componentTypeName(c.type);
  const children = (list: RawComponent[] | undefined) => list?.map(formatComponent) ?? [];
  if (c.type === 2)
    return {
      type,
      style: BUTTON_STYLES[c.style ?? 0] ?? c.style,
      label: c.label,
      emoji: emojiText(c.emoji),
      custom_id: c.custom_id,
      url: c.url,
      sku_id: c.sku_id,
      disabled: !!c.disabled
    };
  if (isSelect(c.type))
    return {
      type,
      custom_id: c.custom_id,
      placeholder: c.placeholder,
      min_values: c.min_values ?? 1,
      max_values: c.max_values ?? 1,
      disabled: !!c.disabled,
      options: c.options?.map((o) => ({
        label: o.label,
        value: o.value,
        description: o.description,
        emoji: emojiText(o.emoji),
        default: !!o.default
      })),
      channel_types: c.channel_types
    };
  switch (c.type) {
    case 1:
    case 17:
      return { type, accent_color: c.accent_color ?? undefined, spoiler: c.spoiler, components: children(c.components) };
    case 4:
      return {
        type,
        custom_id: c.custom_id,
        label: c.label,
        style: c.style === 2 ? 'paragraph' : 'short',
        placeholder: c.placeholder,
        required: c.required ?? true,
        min_length: c.min_length,
        max_length: c.max_length,
        value: c.value
      };
    case 9:
      return { type, components: children(c.components), accessory: c.accessory && formatComponent(c.accessory) };
    case 10:
      return { type, content: c.content };
    case 11:
      return { type, url: c.media?.url, description: c.description };
    case 12:
      return { type, items: c.items?.map((item) => ({ url: item.media?.url, description: item.description })) ?? [] };
    case 13:
      return { type, url: c.file?.url, spoiler: c.spoiler };
    case 14:
      return { type, divider: c.divider ?? true, spacing: c.spacing };
    case 18:
      return { type, label: c.label, description: c.description, component: c.component && formatComponent(c.component) };
    default:
      return { type, custom_id: c.custom_id };
  }
}

/** Every component in a tree, depth first, including section accessories and label children. */
export function* walkComponents(list: RawComponent[] | undefined): Generator<RawComponent> {
  for (const c of list ?? []) {
    yield c;
    yield* walkComponents(c.components);
    if (c.accessory) yield* walkComponents([c.accessory]);
    if (c.component) yield* walkComponents([c.component]);
  }
}

function formatInteraction(m: RawMessage) {
  const meta = m.interaction_metadata;
  const legacy = m.interaction;
  if (!meta && !legacy) return null;
  const user = meta?.user ?? legacy?.user;
  return {
    id: meta?.id ?? legacy?.id ?? null,
    type: meta?.type ?? legacy?.type ?? null,
    name: meta?.name ?? legacy?.name ?? null,
    user: user ? { id: user.id, username: user.username } : null
  };
}

export function formatMessage(m: RawMessage) {
  const flags = m.flags ?? 0;
  return {
    id: m.id,
    channel_id: m.channel_id,
    author: m.author ? { id: m.author.id, username: m.author.username, display_name: m.author.global_name ?? null, bot: !!m.author.bot } : null,
    content: m.content ?? '',
    timestamp: m.timestamp ?? null,
    edited: m.edited_timestamp != null,
    reply_to: m.message_reference?.message_id ?? null,
    flags,
    ephemeral: (flags & MessageFlags.EPHEMERAL) !== 0,
    loading: (flags & MessageFlags.LOADING) !== 0,
    application_id: m.application_id ?? null,
    interaction: formatInteraction(m),
    attachments: m.attachments?.map((a) => ({ filename: a.filename, url: a.url })) ?? [],
    embeds: m.embeds?.map(formatEmbed) ?? [],
    components: m.components?.map(formatComponent) ?? [],
    reactions:
      m.reactions?.map((r) => ({
        emoji: r.emoji.id ? `${r.emoji.name}:${r.emoji.id}` : r.emoji.name,
        count: r.count,
        me: r.me
      })) ?? []
  };
}

export type FormattedMessage = ReturnType<typeof formatMessage>;

// Messages the client received while the plugin ran, per channel, newest last. In memory only.
const PER_CHANNEL = 50;
const CHANNELS = 100;
const received = new Map<string, Map<string, RawMessage>>();

/** Records a message from MESSAGE_CREATE or MESSAGE_UPDATE and returns it merged with what was known before. */
export function rememberMessage(message: RawMessage) {
  let channel = received.get(message.channel_id);
  if (channel) received.delete(message.channel_id);
  else channel = new Map();
  received.set(message.channel_id, channel);
  if (received.size > CHANNELS) received.delete(received.keys().next().value as string);

  const merged = { ...channel.get(message.id), ...message };
  channel.set(message.id, merged);
  if (channel.size > PER_CHANNEL) channel.delete(channel.keys().next().value as string);
  return merged;
}

export const receivedMessages = (channelId: string) => [...(received.get(channelId)?.values() ?? [])];

export const findReceivedMessage = (channelId: string, messageId: string) => received.get(channelId)?.get(messageId);

export const forgetMessage = (channelId: string, messageId: string) => void received.get(channelId)?.delete(messageId);

export const forgetMessages = () => received.clear();

/** Orders snowflakes as numbers. */
export const compareIds = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
