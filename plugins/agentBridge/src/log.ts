/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Shared by native.ts (Electron main) and the renderer, so it must not import Equicord modules.
//
// Privacy: entries end up on screen and in "Copy logs", which people paste into issues. Never put the
// bearer token, Authorization headers, message contents, or tool argument values in a log message.
// Tool names, argument keys, status codes, and error messages are fine.

export type LogLevel = 'info' | 'warn' | 'error';
export type LogSource = 'server' | 'plugin';

export interface LogEntry {
  time: number;
  level: LogLevel;
  source: LogSource;
  message: string;
}

export const LOG_CAP = 200;

export function createLog(source: LogSource, { cap = LOG_CAP, onAdd }: { cap?: number; onAdd?: (entry: LogEntry) => void } = {}) {
  let entries: LogEntry[] = [];
  const add = (level: LogLevel, message: string) => {
    const entry: LogEntry = { time: Date.now(), level, source, message };
    entries.push(entry);
    if (entries.length > cap) entries = entries.slice(-cap);
    onAdd?.(entry);
  };
  return {
    info: (message: string) => add('info', message),
    warn: (message: string) => add('warn', message),
    error: (message: string) => add('error', message),
    list: (): LogEntry[] => [...entries],
    clear: () => void (entries = [])
  };
}

/** Merges logs from both sides, oldest first. Entries with the same time keep their order. */
export function mergeLogs(...lists: LogEntry[][]) {
  return lists.flat().sort((a, b) => a.time - b.time);
}

export const formatTime = (time: number) => new Date(time).toLocaleTimeString([], { hour12: false });
export const formatLevel = (level: LogLevel) => level.toUpperCase().padEnd(5);
export const formatSource = (source: LogSource) => source.padEnd(6);

export function formatEntry(entry: LogEntry) {
  return `${formatTime(entry.time)} ${formatLevel(entry.level)} ${formatSource(entry.source)} ${entry.message}`;
}

/** Shortens text an untrusted client controls, such as a method or tool name, before it goes in a log. */
export function clip(value: unknown, max = 64) {
  const text = String(value);
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
