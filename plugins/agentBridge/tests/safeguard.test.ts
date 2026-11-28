import { createLog } from '../src/log';
import { autoPauseReason, createSafeguard, type SafeguardLimits } from '../src/safeguard';
import { ToolError } from '../src/tools';

let limits: SafeguardLimits;
let log: ReturnType<typeof createLog>;
let pause: ReturnType<typeof vi.fn<(reason: string) => void>>;
let safeguard: ReturnType<typeof createSafeguard>;

const act = async (tool = 'send_message', action: () => unknown = () => 'sent') => (await safeguard.admit(tool)).run(action);

/** Settles `promise` without letting it fail the test, so pending state can be inspected. */
const track = <T>(promise: Promise<T>) => {
  const state: { done: boolean; value?: T; error?: unknown } = { done: false };
  promise.then(
    (value) => Object.assign(state, { done: true, value }),
    (error) => Object.assign(state, { done: true, error })
  );
  return state;
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-28T12:00:00Z') });
  limits = { maxActionsPerMinute: 3, minActionInterval: 0, pauseActions: false };
  log = createLog('plugin');
  pause = vi.fn((_reason: string) => void (limits.pauseActions = true));
  safeguard = createSafeguard({ limits: () => limits, pause, log });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('rate window', () => {
  test('rejects the action over the limit and tells the agent when to retry', async () => {
    await act();
    await act();
    await act();
    vi.advanceTimersByTime(20_000);

    await expect(act()).rejects.toThrow(new ToolError('Rate limit: at most 3 actions per minute. Retry in 40 seconds.'));
  });

  test('admits again once the oldest action leaves the sliding window', async () => {
    limits.maxActionsPerMinute = 2;
    await act();
    vi.advanceTimersByTime(30_000);
    await act();
    vi.advanceTimersByTime(30_001);

    await expect(act()).resolves.toBe('sent');
    await expect(act()).rejects.toThrow('Retry in 30 seconds.');
  });

  test('logs a warning with the tool name and reason, without argument values', async () => {
    limits.maxActionsPerMinute = 1;
    await act('add_reaction');
    await act('add_reaction').catch(() => {});

    expect(log.list().map(({ level, message }) => ({ level, message }))).toEqual([
      { level: 'warn', message: 'Blocked add_reaction: over the limit of 1 actions per minute.' }
    ]);
  });

  test('counts parallel actions that have not been sent yet', async () => {
    limits.maxActionsPerMinute = 2;
    await safeguard.admit('send_message');
    await safeguard.admit('send_message');

    await expect(safeguard.admit('send_message')).rejects.toThrow('Retry in 60 seconds.');
  });

  test('0 means no limit', async () => {
    limits.maxActionsPerMinute = 0;
    for (let i = 0; i < 100; i++) await act();

    await expect(act()).resolves.toBe('sent');
  });
});

describe('minimum interval', () => {
  test('waits out exactly the rest of the gap, then sends', async () => {
    limits.minActionInterval = 2;
    await act();
    vi.advanceTimersByTime(500);

    const next = track(act());
    await vi.advanceTimersByTimeAsync(1_499);
    expect(next.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(next).toEqual({ done: true, value: 'sent' });
  });

  test('does not wait when the gap has already passed', async () => {
    limits.minActionInterval = 2;
    await act();
    vi.advanceTimersByTime(5_000);

    const next = track(act());
    await vi.advanceTimersByTimeAsync(0);
    expect(next).toEqual({ done: true, value: 'sent' });
  });

  test('never waits longer than the interval: an action behind a waiting one is rejected', async () => {
    limits.minActionInterval = 2;
    await act();
    const waiting = track(act());

    await expect(act()).rejects.toThrow(new ToolError('Another action is already waiting to be sent. Retry in 4 seconds.'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(waiting).toEqual({ done: true, value: 'sent' });
  });

  test('measures the gap from when the action was sent, so approval time counts toward it', async () => {
    limits.minActionInterval = 2;
    const admission = await safeguard.admit('send_message');
    vi.advanceTimersByTime(10_000); // the approval prompt stays open
    await admission.run(() => 'sent');

    const next = track(act());
    await vi.advanceTimersByTimeAsync(1_999);
    expect(next.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(next.done).toBe(true);
  });

  test('a denied action gives its slot back, so the next one does not wait for it', async () => {
    limits.minActionInterval = 2;
    (await safeguard.admit('send_message')).cancel();

    const next = track(act());
    await vi.advanceTimersByTimeAsync(0);
    expect(next.done).toBe(true);
  });

  test('0 turns the gap off', async () => {
    await act();

    const next = track(act());
    await vi.advanceTimersByTimeAsync(0);
    expect(next.done).toBe(true);
  });
});

describe('pause', () => {
  test('rejects every action and logs why', async () => {
    limits.pauseActions = true;
    const action = vi.fn();

    await expect(act('delete_message', action)).rejects.toThrow('The user has paused agent actions.');
    expect(action).not.toHaveBeenCalled();
    expect(log.list()).toEqual([expect.objectContaining({ level: 'warn', message: 'Blocked delete_message: actions are paused.' })]);
  });

  test('rejects an admitted action when actions were paused while its prompt was open', async () => {
    limits.maxActionsPerMinute = 1;
    const admission = await safeguard.admit('send_message');
    limits.pauseActions = true;
    const action = vi.fn();

    await expect(admission.run(action)).rejects.toThrow('paused');
    expect(action).not.toHaveBeenCalled();
    limits.pauseActions = false;
    await expect(act()).resolves.toBe('sent');
  });
});

describe('what counts toward the window', () => {
  beforeEach(() => {
    limits.maxActionsPerMinute = 1;
  });

  test('a denied action does not count', async () => {
    (await safeguard.admit('send_message')).cancel();

    await expect(act()).resolves.toBe('sent');
  });

  test('a rejected action does not count', async () => {
    await act();
    vi.advanceTimersByTime(30_000);
    await act().catch(() => {});
    vi.advanceTimersByTime(30_001);

    await expect(act()).resolves.toBe('sent');
  });

  test('an action that fails with a ToolError before reaching Discord does not count', async () => {
    await expect(
      act('send_message', () => {
        throw new ToolError("You can't send messages in this channel.");
      })
    ).rejects.toThrow(ToolError);

    await expect(act()).resolves.toBe('sent');
  });

  test('an action Discord refused still counts', async () => {
    await act('send_message', () => Promise.reject({ status: 403, body: { message: 'Missing Access' } })).catch(() => {});

    await expect(act()).rejects.toThrow('Rate limit');
  });
});

describe('auto-pause', () => {
  test.each([
    ['HTTP 429', { status: 429, body: { message: 'You are being rate limited.', retry_after: 1.5 } }, 'Discord rate limited an action (HTTP 429)'],
    [
      'a captcha requirement',
      { status: 400, body: { captcha_key: ['captcha-required'], captcha_sitekey: 'site', captcha_service: 'hcaptcha' } },
      'Discord asked for a captcha'
    ]
  ])('pauses actions and logs an error on %s', async (_, discordError, reason) => {
    await expect(act('add_reaction', () => Promise.reject(discordError))).rejects.toBe(discordError);

    expect(pause).toHaveBeenCalledExactlyOnceWith(reason);
    expect(log.list()).toEqual([
      expect.objectContaining({ level: 'error', message: `Paused agent actions: ${reason} on add_reaction. Turn off "Pause agents" to resume.` })
    ]);
    await expect(act()).rejects.toThrow('paused');
  });

  test('does not pause on other Discord errors', async () => {
    await act('edit_message', () => Promise.reject({ status: 403, body: { message: 'Missing Access' } })).catch(() => {});

    expect(pause).not.toHaveBeenCalled();
  });

  test.each([undefined, null, 'boom', new Error('boom'), { status: 500 }, { body: {} }])('autoPauseReason ignores %o', (err) => {
    expect(autoPauseReason(err)).toBeUndefined();
  });
});
