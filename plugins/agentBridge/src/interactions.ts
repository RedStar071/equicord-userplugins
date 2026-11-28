/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Waits for what an interaction caused, through the dispatcher events the gateway sends to this session:
// INTERACTION_CREATE (id for our nonce), INTERACTION_SUCCESS, INTERACTION_FAILURE, INTERACTION_MODAL_CREATE,
// and the MESSAGE_CREATE / MESSAGE_UPDATE of the reply. Also holds the modals bots open and the component and
// modal submit payloads.

import { type Args, SNOWFLAKE, ToolError } from './args';
import { type FluxAction, listen } from './flux';
import {
  compareIds,
  formatMessage,
  type FormattedMessage,
  forgetMessage,
  isSelect,
  MessageFlags,
  type RawComponent,
  type RawMessage,
  receivedMessages,
  rememberMessage,
  walkComponents
} from './messages';

export interface Modal {
  id: string;
  nonce?: string;
  channel_id: string;
  custom_id: string;
  title: string;
  application: { id: string; name?: string };
  components: RawComponent[];
  received: number;
}

export type InteractionStatus = 'sent' | 'responded' | 'updated' | 'modal' | 'failed' | 'deferred' | 'acknowledged' | 'no_response';

export interface InteractionOutcome {
  status: InteractionStatus;
  nonce: string;
  interaction_id: string | null;
  message?: FormattedMessage;
  modal?: ReturnType<typeof formatModal>;
  error?: string;
}

const MODAL_TTL = 15 * 60_000;
const MODAL_CAP = 20;
const modals = new Map<string, Modal>();

const str = (value: unknown) => (typeof value === 'string' ? value : undefined);
const nonceOf = (action: FluxAction) => (action.nonce == null ? undefined : String(action.nonce));
const isMessage = (value: unknown): value is RawMessage =>
  typeof value === 'object' && value !== null && typeof (value as RawMessage).id === 'string' && typeof (value as RawMessage).channel_id === 'string';

/** Records a modal from INTERACTION_MODAL_CREATE. Reads both API and client spellings of the fields. */
export function rememberModal(action: FluxAction): Modal | undefined {
  const id = str(action.id);
  const application = action.application as Modal['application'] | undefined;
  const channelId = str(action.channel_id) ?? str(action.channelId);
  if (!id || !application?.id || !channelId) return;
  const modal: Modal = {
    id,
    nonce: nonceOf(action),
    channel_id: channelId,
    custom_id: str(action.custom_id) ?? str(action.customId) ?? '',
    title: str(action.title) ?? '',
    application: { id: application.id, name: application.name },
    components: Array.isArray(action.components) ? (action.components as RawComponent[]) : [],
    received: Date.now()
  };
  modals.set(id, modal);
  for (const [key, old] of modals) if (modals.size > MODAL_CAP || Date.now() - old.received > MODAL_TTL) modals.delete(key);
  return modal;
}

export function getModal(id: string) {
  const modal = modals.get(id);
  if (!modal || Date.now() - modal.received > MODAL_TTL)
    throw new ToolError('That modal is gone or expired. Run the command or press the button again.');
  return modal;
}

export const forgetModal = (id: string) => void modals.delete(id);
export const forgetModals = () => modals.clear();

interface ModalField {
  input: RawComponent;
  label?: string;
  description?: string;
}

function modalFields(modal: Modal) {
  const fields: ModalField[] = [];
  const text: string[] = [];
  for (const c of modal.components) {
    if (c.type === 1) for (const input of c.components ?? []) fields.push({ input, label: input.label });
    else if (c.type === 18 && c.component) fields.push({ input: c.component, label: c.label, description: c.description });
    else if (c.type === 10 && c.content) text.push(c.content);
  }
  return { fields, text };
}

const isRequired = (input: RawComponent) => input.required ?? true;

export function formatModal(modal: Modal) {
  const { fields, text } = modalFields(modal);
  return {
    id: modal.id,
    title: modal.title,
    custom_id: modal.custom_id,
    channel_id: modal.channel_id,
    application: modal.application,
    text,
    fields: fields.map(({ input, label, description }) => ({
      custom_id: input.custom_id,
      type: input.type === 4 ? 'text_input' : isSelect(input.type) ? 'select' : 'other',
      label,
      description,
      style: input.type === 4 ? (input.style === 2 ? 'paragraph' : 'short') : undefined,
      required: isRequired(input),
      placeholder: input.placeholder,
      min_length: input.min_length,
      max_length: input.max_length,
      value: input.value,
      min_values: isSelect(input.type) ? (input.min_values ?? 1) : undefined,
      max_values: isSelect(input.type) ? (input.max_values ?? 1) : undefined,
      options: input.options?.map((o) => ({ label: o.label, value: o.value, description: o.description }))
    }))
  };
}

/** Checks select values against the component and maps option labels to values. */
export function selectValues(component: RawComponent, values: unknown, what: string) {
  if (!Array.isArray(values) || values.some((v) => typeof v !== 'string')) throw new ToolError(`${what} needs values, an array of strings.`);
  const min = component.min_values ?? 1;
  const max = component.max_values ?? 1;
  if (values.length < min || values.length > max) throw new ToolError(`${what} takes ${min === max ? min : `${min} to ${max}`} values.`);
  if (component.type !== 3) {
    if (!values.every((v) => SNOWFLAKE.test(v))) throw new ToolError(`${what} takes Discord ID strings.`);
    return values as string[];
  }
  return (values as string[]).map((v) => {
    const option = component.options?.find((o) => o.value === v) ?? component.options?.find((o) => o.label.toLowerCase() === v.toLowerCase());
    if (!option) throw new ToolError(`${what} has no option like that. Its options are ${component.options?.map((o) => o.value).join(', ')}.`);
    return option.value;
  });
}

interface SubmittedInput {
  type: number;
  custom_id?: string;
  value?: string;
  values?: string[];
}

interface SubmittedRow {
  type: number;
  components?: SubmittedInput[];
  component?: SubmittedInput;
}

export function modalSubmission(modal: Modal, values: Args): SubmittedRow[] {
  const { fields } = modalFields(modal);
  const ids = fields.map((f) => f.input.custom_id);
  const unknown = Object.keys(values).filter((key) => !ids.includes(key));
  if (unknown.length > 0) throw new ToolError(`The modal has no field ${unknown.join(', ')}. Its fields are ${ids.join(', ')}.`);
  const missing = fields.filter((f) => isRequired(f.input) && values[f.input.custom_id ?? ''] == null).map((f) => f.input.custom_id);
  if (missing.length > 0) throw new ToolError(`The modal is missing required fields: ${missing.join(', ')}.`);

  const submitted = (input: RawComponent): SubmittedInput => {
    const value = values[input.custom_id ?? ''];
    const what = `Field ${input.custom_id}`;
    if (input.type === 4) {
      if (value != null && typeof value !== 'string') throw new ToolError(`${what} must be a string.`);
      const s = value ?? '';
      if (s && ((input.min_length != null && s.length < input.min_length) || (input.max_length != null && s.length > input.max_length)))
        throw new ToolError(`${what} must be ${input.min_length ?? 0} to ${input.max_length ?? 4000} characters long.`);
      return { type: 4, custom_id: input.custom_id, value: s };
    }
    if (isSelect(input.type)) return { type: input.type, custom_id: input.custom_id, values: value == null ? [] : selectValues(input, value, what) };
    throw new ToolError(`${what} is a kind of input submit_modal does not support.`);
  };

  return modal.components.flatMap((c): SubmittedRow[] => {
    if (c.type === 1) return [{ type: 1, components: (c.components ?? []).map(submitted) }];
    if (c.type === 18 && c.component) return [{ type: 18, component: submitted(c.component) }];
    return [];
  });
}

/** Buttons and selects on a message, including those inside Components V2 containers and sections. */
export function findComponent(message: RawMessage, customId: string) {
  for (const c of walkComponents(message.components)) if (c.custom_id === customId && (c.type === 2 || isSelect(c.type))) return c;
  throw new ToolError('No button or select menu with that custom_id on the message. Read the message to see its components.');
}

interface WatchOptions {
  nonce: string;
  channelId: string;
  /** The message whose component was used. Its MESSAGE_UPDATE counts as the reply. */
  sourceMessageId?: string;
}

/**
 * Starts listening for the result of an interaction. Create it before sending the interaction, since the gateway
 * events can arrive before the HTTP request returns.
 */
export function watchInteraction({ nonce, channelId, sourceMessageId }: WatchOptions) {
  let interactionId: string | undefined;
  let acknowledged = false;
  let deferred: RawMessage | undefined;
  let outcome: InteractionOutcome | undefined;
  let resolve: ((outcome: InteractionOutcome) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const early: RawMessage[] = [];

  const finish = (result: Omit<InteractionOutcome, 'nonce' | 'interaction_id'>) => {
    if (outcome) return;
    outcome = { ...result, nonce, interaction_id: interactionId ?? null };
    stop();
    resolve?.(outcome);
  };

  const ours = (m: RawMessage) =>
    m.nonce != null && String(m.nonce) === nonce
      ? true
      : !!interactionId && (m.interaction_metadata?.id === interactionId || m.interaction?.id === interactionId);

  const consider = (m: RawMessage, update: boolean) => {
    if (m.channel_id !== channelId) return;
    const loading = ((m.flags ?? 0) & MessageFlags.LOADING) !== 0;
    if (update && (m.id === sourceMessageId || m.id === deferred?.id)) {
      if (loading) return;
      return finish({ status: m.id === sourceMessageId ? 'updated' : 'responded', message: formatMessage(m) });
    }
    if (!ours(m)) {
      if (!update && !interactionId) early.push(m);
      return;
    }
    if (loading) deferred = m;
    else finish({ status: 'responded', message: formatMessage(m) });
  };

  const onMessage = (update: boolean) => (action: FluxAction) => {
    if (!isMessage(action.message) || action.optimistic) return;
    consider(rememberMessage(action.message), update);
  };

  const unsubscribe = listen({
    INTERACTION_CREATE(action) {
      if (nonceOf(action) !== nonce) return;
      interactionId = str(action.id) ?? str(action.interactionId);
      for (const m of early.splice(0)) consider(m, false);
    },
    INTERACTION_SUCCESS(action) {
      if (nonceOf(action) !== nonce) return;
      interactionId ??= str(action.id) ?? str(action.interactionId);
      acknowledged = true;
    },
    INTERACTION_FAILURE(action) {
      if (nonceOf(action) !== nonce) return;
      const reason = action.errorMessage ?? action.error_message ?? action.reasonCode ?? action.reason_code;
      finish({
        status: 'failed',
        error: `The interaction failed: the application did not respond in time or rejected it${reason == null ? '' : ` (${String(reason)})`}.`
      });
    },
    INTERACTION_MODAL_CREATE(action) {
      if (nonceOf(action) !== nonce) return;
      const modal = rememberModal(action);
      if (modal) finish({ status: 'modal', modal: formatModal(modal) });
    },
    MESSAGE_CREATE: onMessage(false),
    MESSAGE_UPDATE: onMessage(true)
  });

  function stop() {
    clearTimeout(timer);
    unsubscribe();
  }

  return {
    /** Resolves with the reply, the modal, the failure, or, after the timeout, the best status seen so far. */
    result(timeoutMs: number) {
      if (outcome) return Promise.resolve(outcome);
      return new Promise<InteractionOutcome>((done) => {
        resolve = done;
        timer = setTimeout(
          () =>
            finish(deferred ? { status: 'deferred', message: formatMessage(deferred) } : { status: acknowledged ? 'acknowledged' : 'no_response' }),
          timeoutMs
        );
      });
    },
    stop,
    sent: () => ({ status: 'sent' as const, nonce, interaction_id: interactionId ?? null })
  };
}

export interface WaitForMessages {
  channelId: string;
  after?: string;
  authorId?: string;
  timeoutMs: number;
  /** After the first match, how long to keep collecting messages that arrive together. */
  settleMs?: number;
}

/** Waits for new or edited messages in a channel. With `after`, messages the client already received count too. */
export function waitForMessages({ channelId, after, authorId, timeoutMs, settleMs = 500 }: WaitForMessages) {
  const matches = (m: RawMessage) =>
    m.channel_id === channelId && (!authorId || m.author?.id === authorId) && (!after || compareIds(m.id, after) > 0);
  const already = after ? receivedMessages(channelId).filter((m) => m.author && matches(m)) : [];
  if (already.length > 0 || timeoutMs === 0) return Promise.resolve({ messages: already.map(formatMessage), timed_out: already.length === 0 });

  return new Promise<{ messages: FormattedMessage[]; timed_out: boolean }>((resolve) => {
    const found = new Map<string, RawMessage>();
    let settle: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      clearTimeout(settle);
      stop();
      resolve({ messages: [...found.values()].map(formatMessage), timed_out: found.size === 0 });
    };
    const onMessage = (action: FluxAction) => {
      if (!isMessage(action.message) || action.optimistic) return;
      const m = rememberMessage(action.message);
      if (!matches(m)) return;
      found.set(m.id, m);
      settle ??= setTimeout(finish, settleMs);
    };
    const stop = listen({ MESSAGE_CREATE: onMessage, MESSAGE_UPDATE: onMessage });
    const timer = setTimeout(finish, timeoutMs);
  });
}

/** Plugin lifetime handlers: they remember the messages and modals the client receives. */
export const fluxHandlers = {
  MESSAGE_CREATE(action: FluxAction) {
    if (isMessage(action.message) && !action.optimistic) rememberMessage(action.message);
  },
  MESSAGE_UPDATE(action: FluxAction) {
    if (isMessage(action.message)) rememberMessage(action.message);
  },
  MESSAGE_DELETE(action: FluxAction) {
    const channelId = str(action.channelId) ?? str(action.channel_id);
    const id = str(action.id);
    if (channelId && id) forgetMessage(channelId, id);
  },
  INTERACTION_MODAL_CREATE(action: FluxAction) {
    rememberModal(action);
  }
};
