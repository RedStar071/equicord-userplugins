/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// The action safeguard protects the owner's account from a runaway agent: a loop that sends the same
// message forever, or a burst of reactions. It is not a way to hide automation. The limits are fixed
// and documented, with no random jitter, no simulated typing and no "human like" timing, and an agent
// that hits one gets a plain error saying so. It does not make automating a user account compliant
// with Discord's terms.
//
// Every action passes through it in this order:
//   1. pause check:   while paused, every action is rejected.
//   2. rate window:   at most `maxActionsPerMinute` actions in any sliding 60 second window. Over the
//                     limit, the action is rejected at once with the time the agent may retry.
//   3. interval wait: at least `minActionInterval` seconds between two actions. An action that comes
//                     sooner waits out the rest of the gap, never longer than the interval itself.
//   4. approval:      the prompt in index.tsx, outside this file.
//   5. the action:    `Admission.run`, which counts it and auto-pauses on a 429 or a captcha.
//
// Approval time: the gap is waited out before the prompt opens, and time spent on the prompt counts
// toward the gap of the next action. So an action you allow is sent at once, and the next one waits
// only for what is left of the interval after it was sent. With approvals on you set the pace: two
// prompts allowed in the same second are sent in the same second.
//
// Counting: an action takes a place in the window when it is admitted, so parallel calls can't all
// slip past the limit. It gives the place back when it is denied, rejected, or fails with a ToolError
// before Discord performed it. Once Discord was asked to perform it, it counts, even if Discord
// refused.
//
// Privacy: log messages follow the rule in log.ts. Tool names and reasons only, never argument values.

import { ToolError } from './tools';

const WINDOW_MS = 60_000;

export interface SafeguardLimits {
  /** Actions allowed in any 60 second window. 0 means no limit. */
  maxActionsPerMinute: number;
  /** Minimum seconds between two actions. 0 turns the gap off. */
  minActionInterval: number;
  pauseActions: boolean;
}

export interface SafeguardOptions {
  limits(): SafeguardLimits;
  /** Turns `pauseActions` on and tells the owner why. Called once per auto-pause. */
  pause(reason: string): void;
  log: { warn(message: string): void; error(message: string): void };
}

export interface Admission {
  /** Runs the action. It counts toward the window unless it throws a ToolError. */
  run<T>(action: () => Promise<T> | T): Promise<T>;
  /** Gives the place in the window back, for an action that was denied or never ran. */
  cancel(): void;
}

/** Action vs read comes from the tool definition: every tool that isn't read only is an action. */
export const isAction = (tool: { readOnly: boolean }) => !tool.readOnly;

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Why Discord's answer to an action should pause agents, if it should. Matches RestAPI rejections. */
export function autoPauseReason(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return;
  const { status, body } = err as { status?: unknown; body?: { captcha_key?: unknown; captcha_sitekey?: unknown } };
  if (status === 429) return 'Discord rate limited an action (HTTP 429)';
  if (body && (body.captcha_key != null || body.captcha_sitekey != null)) return 'Discord asked for a captcha';
}

export function createSafeguard({ limits, pause, log }: SafeguardOptions) {
  /** Send times of counted actions, oldest first. */
  let sent: { time: number }[] = [];
  /** Admitted actions that haven't been sent yet, such as ones waiting for approval. */
  let pending = 0;
  /** Earliest time the next action may go out. */
  let nextFree = 0;

  const reject = (tool: string, reason: string, agentMessage: string): never => {
    log.warn(`Blocked ${tool}: ${reason}.`);
    throw new ToolError(agentMessage);
  };

  const checkPaused = (tool: string) => {
    if (limits().pauseActions)
      reject(tool, 'actions are paused', 'The user has paused agent actions. Read tools still work. Wait for the user to resume actions.');
  };

  async function admit(tool: string): Promise<Admission> {
    checkPaused(tool);
    const { maxActionsPerMinute: max, minActionInterval } = limits();
    const now = Date.now();

    sent = sent.filter((entry) => entry.time > now - WINDOW_MS);
    if (max > 0 && sent.length + pending >= max) {
      // The oldest counted action leaves the window first. When the window is full of actions still
      // waiting to be sent, none can leave it sooner than a full window after it is sent.
      const retry = seconds(sent.length ? sent[0].time + WINDOW_MS - now : WINDOW_MS);
      reject(
        tool,
        `over the limit of ${max} actions per minute`,
        `Rate limit: at most ${plural(max, 'action')} per minute. Retry in ${plural(retry, 'second')}.`
      );
    }

    const interval = Math.max(0, minActionInterval) * 1000;
    const start = Math.max(now, nextFree);
    if (start - now > interval) {
      // Another admitted action already holds the next slot. Waiting longer than one interval would
      // be a hidden queue, so say so instead.
      reject(
        tool,
        'another action is waiting for the minimum interval',
        `Another action is already waiting to be sent. Retry in ${plural(seconds(start - now), 'second')}.`
      );
    }

    pending++;
    const previousNextFree = nextFree;
    const claimed = (nextFree = start + interval);
    let done = false;
    const finish = () => {
      done = true;
      pending--;
    };
    if (start > now) await new Promise((resolve) => setTimeout(resolve, start - now));

    return {
      cancel() {
        if (done) return;
        finish();
        if (nextFree === claimed) nextFree = previousNextFree;
      },
      async run(action) {
        if (done) throw new Error('This admission was already used.');
        finish();
        // Actions may have been paused while the approval prompt was open.
        checkPaused(tool);
        const entry = { time: Date.now() };
        sent.push(entry);
        nextFree = Math.max(nextFree, entry.time + interval);
        try {
          return await action();
        } catch (err) {
          // A ToolError means the tool stopped before Discord performed the action.
          if (err instanceof ToolError) sent = sent.filter((e) => e !== entry);
          const reason = autoPauseReason(err);
          if (reason && !limits().pauseActions) {
            log.error(`Paused agent actions: ${reason} on ${tool}. Turn off "Pause agents" to resume.`);
            pause(reason);
          }
          throw err;
        }
      }
    };
  }

  return {
    admit,
    /** Forgets counted actions and the interval, for when the plugin stops. */
    reset() {
      sent = [];
      pending = 0;
      nextFree = 0;
    }
  };
}
