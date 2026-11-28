/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export type Args = Record<string, unknown>;

/** An error whose message is safe to show the agent and to log. Never put argument values in it. */
export class ToolError extends Error {}

export const SNOWFLAKE = /^\d{17,20}$/;

export function snowflake(args: Args, key: string) {
  const value = args[key];
  if (typeof value !== 'string' || !SNOWFLAKE.test(value)) throw new ToolError(`${key} must be a Discord ID string.`);
  return value;
}

export function optionalSnowflake(args: Args, key: string) {
  return args[key] == null ? undefined : snowflake(args, key);
}

export function text(args: Args, key: string, max: number) {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) throw new ToolError(`${key} must be a non empty string.`);
  if (value.length > max) throw new ToolError(`${key} must be at most ${max} characters.`);
  return value;
}

export function optionalText(args: Args, key: string, max: number) {
  return args[key] == null ? undefined : text(args, key, max);
}

export function int(args: Args, key: string, min: number, max: number, fallback: number) {
  const value = args[key] ?? fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw new ToolError(`${key} must be an integer from ${min} to ${max}.`);
  return value;
}

export function record(args: Args, key: string): Args {
  const value = args[key] ?? {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ToolError(`${key} must be an object.`);
  return value as Args;
}
