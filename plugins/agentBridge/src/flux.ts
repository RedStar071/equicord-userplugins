/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { FluxDispatcher } from '@webpack/common';

export interface FluxAction {
  type: string;
  [key: string]: unknown;
}

type Handler = (action: FluxAction) => void;

/** Subscribes to dispatcher actions for the length of one tool call. Returns the unsubscribe function. */
export function listen(handlers: Record<string, Handler>) {
  for (const [type, handler] of Object.entries(handlers)) FluxDispatcher.subscribe(type, handler);
  return () => {
    for (const [type, handler] of Object.entries(handlers)) FluxDispatcher.unsubscribe(type, handler);
  };
}

/** Resolves with the first of these actions, or undefined after the timeout. Subscribes right away, so dispatch after calling it. */
export function nextAction(types: string[], timeoutMs: number) {
  return new Promise<FluxAction | undefined>((resolve) => {
    const done = (action?: FluxAction) => {
      clearTimeout(timer);
      stop();
      resolve(action);
    };
    const stop = listen(Object.fromEntries(types.map((type) => [type, done])));
    const timer = setTimeout(done, timeoutMs);
  });
}
