/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from '@api/Settings';
import { Button } from '@components/Button';
import { CodeBlock } from '@components/CodeBlock';
import { Paragraph } from '@components/Paragraph';
import { copyWithToast } from '@utils/discord';
import { Logger } from '@utils/Logger';
import definePlugin, { OptionType, PluginNative } from '@utils/types';
import { Alerts, showToast } from '@webpack/common';

import { fluxHandlers, forgetModals } from './interactions';
import { LogPanel } from './LogPanel';
import { forgetMessages } from './messages';
import { pluginLog } from './pluginLog';
import { createSafeguard, isAction } from './safeguard';
import { type Args, type Tool, ToolError, tools } from './tools';

const PLUGIN_NAME = 'AgentBridge';
const logger = new Logger(PLUGIN_NAME);
const Native = VencordNative.pluginHelpers.AgentBridge as PluginNative<typeof import('./native')>;

interface WebMcpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: object;
  annotations: {
    readOnlyHint: boolean;
    consequentialHint: boolean;
    untrustedContentHint: boolean;
  };
  execute(input: Args): Promise<string>;
}

interface ModelContext {
  registerTool(tool: WebMcpTool, options?: { signal?: AbortSignal }): unknown;
}

// Equicord marks a plugin enabled and started only after `start()` returns, so track it here.
let running = false;
let webMcpController: AbortController | undefined;
let sessionApproved = false;
let serverError: string | undefined;

const newToken = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');

const settings = definePluginSettings({
  mcpServer: {
    type: OptionType.BOOLEAN,
    description: 'Run a local MCP server so agents like Claude Code can use Discord as you.',
    default: true,
    target: 'DESKTOP',
    onChange: () => restartServer()
  },
  port: {
    type: OptionType.NUMBER,
    description: 'Port of the local MCP server on 127.0.0.1.',
    default: 8765,
    target: 'DESKTOP',
    isValid: (value: number) => (Number.isInteger(value) && value >= 1024 && value <= 65535) || 'Use a port between 1024 and 65535.',
    onChange: () => restartServer()
  },
  webMcp: {
    type: OptionType.BOOLEAN,
    description: 'Register the same tools with WebMCP when the browser supports it.',
    default: true,
    onChange: () => running && registerWebMcp()
  },
  allowActions: {
    type: OptionType.BOOLEAN,
    description: 'Allow agents to send, react, edit, delete, navigate, run commands, and use buttons and forms. When off, only read tools work.',
    default: true
  },
  confirmActions: {
    type: OptionType.BOOLEAN,
    description: 'Ask before every action an agent takes.',
    default: true
  },
  pauseActions: {
    type: OptionType.BOOLEAN,
    description:
      'Pause agents: reject every action while read tools keep working. Turns on by itself when Discord rate limits an action or asks for a captcha.',
    default: false,
    onChange: (paused: boolean) => onPauseChange(paused)
  },
  maxActionsPerMinute: {
    type: OptionType.NUMBER,
    description: 'Most actions agents may take in any one minute. Further actions are rejected with the time to retry. 0 means no limit.',
    default: 10,
    isValid: (value: number) => (Number.isInteger(value) && value >= 0) || 'Use a whole number, 0 or more.'
  },
  minActionInterval: {
    type: OptionType.NUMBER,
    description: 'Fixed minimum gap in seconds between two actions. A sooner action waits out the rest of the gap. 0 turns it off.',
    default: 2,
    isValid: (value: number) => (Number.isFinite(value) && value >= 0 && value <= 60) || 'Use a number of seconds from 0 to 60.'
  },
  pauseReason: {
    type: OptionType.STRING,
    description: 'Why actions were paused automatically.',
    default: '',
    hidden: true
  },
  token: {
    type: OptionType.STRING,
    description: 'Bearer token agents must send. Generated automatically.',
    default: '',
    hidden: true
  }
});

function onPauseChange(paused: boolean) {
  if (paused) return;
  settings.store.pauseReason = '';
  pluginLog.info('Agent actions resumed.');
}

const safeguard = createSafeguard({
  limits: () => settings.store,
  log: pluginLog,
  pause(reason) {
    settings.store.pauseReason = reason;
    settings.store.pauseActions = true;
    showToast({ text: `AgentBridge paused agent actions: ${reason}.`, variant: 'critical' });
  }
});

async function confirmAction(tool: Tool, summary: string) {
  if (sessionApproved || !settings.store.confirmActions) return true;
  const allowed = await new Promise<boolean>((resolve) =>
    Alerts.show({
      title: `An agent wants to: ${tool.title}`,
      body: <Paragraph style={{ whiteSpace: 'pre-wrap' }}>{summary}</Paragraph>,
      confirmText: 'Allow',
      cancelText: 'Deny',
      secondaryConfirmText: 'Allow until restart',
      onConfirm: () => resolve(true),
      onConfirmSecondary: () => resolve((sessionApproved = true)),
      onCancel: () => resolve(false),
      onCloseCallback: () => resolve(false)
    })
  );
  pluginLog.info(`${allowed ? 'Allowed' : 'Denied'} ${tool.name}${allowed && sessionApproved ? ' until restart' : ''}.`);
  return allowed;
}

function errorMessage(err: unknown) {
  if (err instanceof ToolError) return err.message;
  const body = (err as { body?: { message?: string } })?.body;
  if (body?.message) return `Discord rejected the request: ${body.message}`;
  logger.error('Tool failed', err);
  return 'The tool failed inside Discord.';
}

/** The one gate every action passes: allowActions, then the safeguard, then approval. See safeguard.ts. */
async function runAction(tool: Tool, args: Args) {
  if (!settings.store.allowActions) throw new ToolError('The user has turned off agent actions. Only read tools are available.');
  const admission = await safeguard.admit(tool.name);
  try {
    if (!(await confirmAction(tool, (await tool.confirm?.(args)) ?? `${tool.title} with ${JSON.stringify(args)}`)))
      throw new ToolError('The user denied this action.');
  } catch (err) {
    admission.cancel();
    throw err;
  }
  return admission.run(() => tool.run(args));
}

async function runTool(name: string, args: Args) {
  const tool = tools.find((t) => t.name === name);
  try {
    if (!tool) throw new ToolError(`Unknown tool ${name}.`);
    const data = isAction(tool) ? await runAction(tool, args) : await tool.run(args);
    return { isError: false, text: JSON.stringify(data, null, 2), data };
  } catch (err) {
    const text = errorMessage(err);
    pluginLog.warn(`${name} failed: ${text}`);
    return { isError: true, text };
  }
}

const mcpTools = () =>
  tools.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: {
      title: t.title,
      readOnlyHint: !isAction(t),
      destructiveHint: !!t.destructive,
      openWorldHint: true
    }
  }));

async function restartServer() {
  if (IS_WEB || !running) return;
  await Native.stopServer();
  serverError = undefined;
  if (!running || !settings.store.mcpServer) return;
  const res = await Native.startServer(settings.store.port, settings.store.token, mcpTools());
  if (res.ok) return pluginLog.info(`MCP server listening on 127.0.0.1:${settings.store.port}.`);
  serverError = res.error;
  pluginLog.error(`The MCP server did not start: ${res.error}`);
  showToast({ text: `AgentBridge: ${res.error}`, variant: 'critical' });
}

function registerWebMcp() {
  webMcpController?.abort();
  webMcpController = undefined;
  const modelContext =
    (document as Document & { modelContext?: ModelContext }).modelContext ?? (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
  if (!settings.store.webMcp || !modelContext) return;

  const controller = (webMcpController = new AbortController());
  for (const tool of tools) {
    Promise.resolve(
      modelContext.registerTool(
        {
          name: tool.name,
          title: tool.title,
          description: tool.description,
          inputSchema: tool.inputSchema,
          annotations: {
            readOnlyHint: !isAction(tool),
            consequentialHint: isAction(tool),
            untrustedContentHint: !!tool.untrusted
          },
          execute: async (input) => (await runTool(tool.name, input ?? {})).text
        },
        { signal: controller.signal }
      )
    ).catch((err) => logger.warn(`WebMCP rejected ${tool.name}`, err));
  }
  logger.info(`Registered ${tools.length} WebMCP tools`);
}

function PauseStatus() {
  const { pauseActions, pauseReason } = settings.use(['pauseActions', 'pauseReason']);
  if (!pauseActions) return null;
  return (
    <Paragraph style={{ color: 'var(--text-feedback-warning)', marginBottom: 8 }}>
      {pauseReason
        ? `Agent actions are paused: ${pauseReason}. Turn off "Pause agents" to resume.`
        : 'Agent actions are paused. Read tools still work.'}
    </Paragraph>
  );
}

function SettingsAbout() {
  const { port, token, mcpServer } = settings.use(['port', 'token', 'mcpServer']);
  const url = `http://127.0.0.1:${port}/mcp`;
  const claudeCommand = `claude mcp add --transport http discord ${url} --header "Authorization: Bearer ${token}"`;
  const json = JSON.stringify(
    {
      mcpServers: {
        discord: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } }
      }
    },
    null,
    2
  );

  if (IS_WEB)
    return <Paragraph>The MCP server needs the desktop app. On web, tools are exposed through WebMCP when the browser supports it.</Paragraph>;
  if (!mcpServer) return <Paragraph>The MCP server is off.</Paragraph>;

  return (
    <>
      <Paragraph>
        {serverError ?? `Agents connect to ${url} with the bearer token below. Treat the token like a password: anyone holding it can act as you.`}
      </Paragraph>
      <CodeBlock lang="sh" content={claudeCommand} />
      <div style={{ display: 'flex', gap: 8 }}>
        <Button size="small" onClick={() => copyWithToast(claudeCommand)}>
          Copy Claude Code command
        </Button>
        <Button size="small" variant="secondary" onClick={() => copyWithToast(json)}>
          Copy MCP JSON config
        </Button>
        <Button
          size="small"
          variant="dangerPrimary"
          onClick={() => {
            settings.store.token = newToken();
            restartServer();
          }}
        >
          Regenerate token
        </Button>
      </div>
    </>
  );
}

export default definePlugin({
  name: 'AgentBridge',
  description: 'Lets AI agents use Discord as you through a local MCP server and WebMCP, with approval prompts for actions.',
  authors: [{ name: 'RedStar071', id: 0n }],
  settings,
  settingsAboutComponent: () => (
    <>
      <PauseStatus />
      <SettingsAbout />
      <LogPanel />
    </>
  ),
  runTool,
  flux: fluxHandlers,

  start() {
    running = true;
    settings.store.token ||= newToken();
    restartServer();
    registerWebMcp();
  },

  stop() {
    running = false;
    if (!IS_WEB) Native.stopServer();
    webMcpController?.abort();
    webMcpController = undefined;
    sessionApproved = false;
    safeguard.reset();
    forgetMessages();
    forgetModals();
  }
});
