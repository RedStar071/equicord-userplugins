import { FluxDispatcher, resetFlux, subscriberCount } from '@webpack/common';

import { ToolError } from '../src/args';
import {
  findComponent,
  fluxHandlers,
  forgetModals,
  formatModal,
  getModal,
  modalSubmission,
  rememberModal,
  selectValues,
  waitForMessages,
  watchInteraction
} from '../src/interactions';
import { forgetMessages, rememberMessage } from '../src/messages';
import { CHANNEL, ephemeralPanel, INTERACTION, modalCreate, NONCE, pongReply, thinking } from './fixtures';

const emit = (action: { type: string; [key: string]: unknown }) => void FluxDispatcher.dispatch(action);
const created = (message: object) => emit({ type: 'MESSAGE_CREATE', channelId: CHANNEL, message, optimistic: false });
const updated = (message: object) => emit({ type: 'MESSAGE_UPDATE', message });
const ack = () => {
  emit({ type: 'INTERACTION_CREATE', id: INTERACTION, nonce: NONCE });
  emit({ type: 'INTERACTION_SUCCESS', id: INTERACTION, nonce: NONCE });
};

beforeEach(() => {
  resetFlux();
  forgetMessages();
  forgetModals();
  vi.useFakeTimers({ now: Date.parse('2026-11-28T14:00:00Z') });
});

afterEach(() => vi.useRealTimers());

describe('watchInteraction', () => {
  test('returns the reply that references the interaction', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    ack();
    created({ ...pongReply, id: '400000000000000049', interaction_metadata: { id: '1310000000000000999' }, interaction: undefined });
    created(pongReply);
    const outcome = await watch.result(5_000);
    expect(outcome).toMatchObject({
      status: 'responded',
      nonce: NONCE,
      interaction_id: INTERACTION,
      message: { id: pongReply.id, embeds: [{ title: '🏓 Pong!' }] }
    });
    expect(subscriberCount()).toBe(0);
  });

  test('matches a reply that arrives before INTERACTION_CREATE', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    created(pongReply);
    ack();
    expect(await watch.result(5_000)).toMatchObject({ status: 'responded', message: { id: pongReply.id } });
  });

  test('returns ephemeral replies, flagged as ephemeral', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    ack();
    created(ephemeralPanel);
    expect(await watch.result(5_000)).toMatchObject({ status: 'responded', message: { id: ephemeralPanel.id, ephemeral: true } });
  });

  test('waits through a deferred reply until the bot edits it', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    const result = watch.result(5_000);
    ack();
    created(thinking);
    updated({ id: thinking.id, channel_id: CHANNEL, flags: 0, content: 'Done', embeds: pongReply.embeds });
    expect(await result).toMatchObject({
      status: 'responded',
      message: { id: thinking.id, loading: false, content: 'Done', author: { username: 'WolfStar Beta' } }
    });
  });

  test.each([
    ['no events', () => {}, { status: 'no_response' }],
    ['an acknowledgement only', ack, { status: 'acknowledged', interaction_id: INTERACTION }],
    ['a deferred reply that never finishes', () => (ack(), created(thinking)), { status: 'deferred', message: { id: thinking.id, loading: true } }]
  ])('reports the best status after the timeout with %s', async (_name, events, expected) => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    events();
    const result = watch.result(5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toMatchObject(expected);
    expect(subscriberCount()).toBe(0);
  });

  test('reports a failure', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    emit({ type: 'INTERACTION_CREATE', id: INTERACTION, nonce: NONCE });
    emit({ type: 'INTERACTION_FAILURE', nonce: NONCE, reasonCode: 1 });
    expect(await watch.result(5_000)).toEqual({
      status: 'failed',
      nonce: NONCE,
      interaction_id: INTERACTION,
      error: 'The interaction failed: the application did not respond in time or rejected it (1).'
    });
  });

  test('ignores other interactions', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    emit({ type: 'INTERACTION_FAILURE', nonce: '1310000000000000002' });
    const result = watch.result(1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toMatchObject({ status: 'no_response' });
  });

  test('returns the modal the interaction opened', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL });
    emit(modalCreate);
    const outcome = await watch.result(5_000);
    expect(outcome).toMatchObject({ status: 'modal', modal: { id: modalCreate.id, title: 'Send feedback' } });
    expect(getModal(modalCreate.id).custom_id).toBe('feedback:modal');
  });

  test('treats an edit of the clicked message as the result', async () => {
    const watch = watchInteraction({ nonce: NONCE, channelId: CHANNEL, sourceMessageId: pongReply.id });
    ack();
    updated({ ...pongReply, embeds: [{ title: 'Refreshed' }] });
    expect(await watch.result(5_000)).toMatchObject({ status: 'updated', message: { id: pongReply.id, embeds: [{ title: 'Refreshed' }] } });
  });
});

describe('waitForMessages', () => {
  test('collects the messages that arrive together', async () => {
    const result = waitForMessages({ channelId: CHANNEL, timeoutMs: 10_000 });
    created(pongReply);
    created({ ...ephemeralPanel, channel_id: '300000000000000005' });
    await vi.advanceTimersByTimeAsync(200);
    updated({ id: pongReply.id, channel_id: CHANNEL, content: 'edited' });
    await vi.advanceTimersByTimeAsync(500);
    const { messages, timed_out } = await result;
    expect(timed_out).toBe(false);
    expect(messages).toMatchObject([{ id: pongReply.id, content: 'edited', author: { username: 'WolfStar Beta' } }]);
  });

  test('filters by author', async () => {
    const result = waitForMessages({ channelId: CHANNEL, authorId: '200000000000000001', timeoutMs: 1_000 });
    created(pongReply);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toEqual({ messages: [], timed_out: true });
  });

  test('returns messages newer than after that already arrived', async () => {
    rememberMessage(pongReply);
    const result = await waitForMessages({ channelId: CHANNEL, after: '400000000000000001', timeoutMs: 10_000 });
    expect(result.messages.map((m) => m.id)).toEqual([pongReply.id]);
    expect(await waitForMessages({ channelId: CHANNEL, after: pongReply.id, timeoutMs: 0 })).toEqual({ messages: [], timed_out: true });
  });

  test('sees messages the plugin recorded before the wait started', async () => {
    fluxHandlers.MESSAGE_CREATE({ type: 'MESSAGE_CREATE', message: ephemeralPanel });
    const result = await waitForMessages({ channelId: CHANNEL, after: '400000000000000001', timeoutMs: 10_000 });
    expect(result.messages).toMatchObject([{ id: ephemeralPanel.id, ephemeral: true }]);
  });
});

describe('components', () => {
  test('finds buttons and selects inside Components V2 layouts', () => {
    expect(findComponent(ephemeralPanel, 'settings:logs:on')).toMatchObject({ type: 2, label: 'Turn on' });
    expect(findComponent(ephemeralPanel, 'settings:lang')).toMatchObject({ type: 3 });
    expect(() => findComponent(pongReply, 'nope')).toThrow(ToolError);
  });

  test.each([
    [['it'], ['it']],
    [['English'], ['en-US']]
  ])('maps select values %o', (values, expected) => {
    expect(selectValues(findComponent(ephemeralPanel, 'settings:lang'), values, 'The menu')).toEqual(expected);
  });

  test.each([
    [undefined, 'The menu needs values, an array of strings.'],
    [[], 'The menu takes 1 values.'],
    [['fr'], 'The menu has no option like that. Its options are en-US, it.']
  ])('rejects select values %o', (values, message) => {
    expect(() => selectValues(findComponent(ephemeralPanel, 'settings:lang'), values, 'The menu')).toThrow(new ToolError(message));
  });
});

describe('modals', () => {
  const modal = () => {
    const remembered = rememberModal(modalCreate);
    if (!remembered) throw new Error('modal not remembered');
    return remembered;
  };

  test('exposes fields with labels, limits and options', () => {
    expect(formatModal(modal())).toMatchObject({
      id: modalCreate.id,
      title: 'Send feedback',
      text: ['Thanks for helping!'],
      fields: [
        { custom_id: 'feedback:subject', type: 'text_input', label: 'Subject', style: 'short', required: true, min_length: 3, max_length: 100 },
        { custom_id: 'feedback:details', type: 'text_input', label: 'Details', description: 'What happened?', style: 'paragraph', required: false },
        { custom_id: 'feedback:area', type: 'select', label: 'Area', required: true, options: [{ value: 'mod' }, { value: 'music' }] }
      ]
    });
  });

  test('builds the submission in the modal layout', () => {
    expect(modalSubmission(modal(), { 'feedback:subject': 'Bug in /ping', 'feedback:area': ['Music'] })).toEqual([
      { type: 1, components: [{ type: 4, custom_id: 'feedback:subject', value: 'Bug in /ping' }] },
      { type: 18, component: { type: 4, custom_id: 'feedback:details', value: '' } },
      { type: 18, component: { type: 3, custom_id: 'feedback:area', values: ['music'] } }
    ]);
  });

  test.each([
    [{ 'feedback:area': ['mod'] }, 'The modal is missing required fields: feedback:subject.'],
    [
      { 'feedback:subject': 'ok', 'feedback:area': ['mod'], extra: 'x' },
      'The modal has no field extra. Its fields are feedback:subject, feedback:details, feedback:area.'
    ],
    [{ 'feedback:subject': 'no', 'feedback:area': ['mod'] }, 'Field feedback:subject must be 3 to 100 characters long.'],
    [{ 'feedback:subject': 5, 'feedback:area': ['mod'] }, 'Field feedback:subject must be a string.']
  ])('rejects %o', (values, message) => {
    expect(() => modalSubmission(modal(), values)).toThrow(new ToolError(message));
  });

  test('expire after 15 minutes', () => {
    modal();
    vi.advanceTimersByTime(15 * 60_000 + 1);
    expect(() => getModal(modalCreate.id)).toThrow('That modal is gone or expired. Run the command or press the button again.');
  });
});
