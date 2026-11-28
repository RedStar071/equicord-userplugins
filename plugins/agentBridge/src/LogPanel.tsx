/*
 * AgentBridge, an Equicord userplugin
 * Copyright (c) 2026 RedStar071
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from '@components/Button';
import { Paragraph } from '@components/Paragraph';
import { copyWithToast } from '@utils/discord';
import { Logger } from '@utils/Logger';
import type { PluginNative } from '@utils/types';
import { useEffect, useRef, useState } from '@webpack/common';

import { createLog, formatEntry, formatLevel, formatSource, formatTime, type LogEntry, type LogLevel, mergeLogs } from './log';

const Native = VencordNative.pluginHelpers.AgentBridge as PluginNative<typeof import('./native')>;

const logger = new Logger('AgentBridge');

/** Renderer side log, mirrored to the DevTools console. See the privacy note in log.ts before adding a message. */
export const pluginLog = createLog('plugin', { onAdd: (entry) => logger[entry.level](entry.message) });

const LEVEL_COLOR: Record<LogLevel, string> = {
  info: 'var(--text-feedback-info, var(--text-link))',
  warn: 'var(--text-feedback-warning)',
  error: 'var(--text-feedback-critical)'
};

async function readLogs() {
  const server = IS_WEB ? [] : await Native.getLogs().catch(() => []);
  return mergeLogs(server, pluginLog.list());
}

const sameLogs = (a: LogEntry[], b: LogEntry[]) =>
  a.length === b.length && a.every((entry, i) => entry.time === b[i].time && entry.message === b[i].message);

export function LogPanel() {
  const [entries, setEntries] = useState<LogEntry[]>(() => pluginLog.list());
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const refresh = useRef(() => {});

  useEffect(() => {
    let mounted = true;
    refresh.current = () => void readLogs().then((next) => mounted && setEntries((prev) => (sameLogs(prev, next) ? prev : next)));
    refresh.current();
    const timer = setInterval(refresh.current, 1000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (atBottom.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [entries]);

  return (
    <>
      <Paragraph style={{ marginTop: 16 }}>
        {IS_WEB
          ? 'Logs. The MCP server only runs in the desktop app, so these come from the plugin alone.'
          : 'Logs from the MCP server and the plugin.'}
      </Paragraph>
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
        style={{
          height: 220,
          overflowY: 'auto',
          padding: 8,
          borderRadius: 4,
          border: '1px solid var(--border-subtle)',
          background: 'var(--background-base-lower)',
          color: 'var(--text-default)',
          fontFamily: 'var(--font-code)',
          fontSize: 12,
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          userSelect: 'text'
        }}
      >
        {entries.length === 0 && <div style={{ color: 'var(--text-muted)' }}>Nothing logged yet.</div>}
        {entries.map((entry, i) => (
          <div key={i}>
            <span style={{ color: 'var(--text-muted)' }}>{formatTime(entry.time)} </span>
            <span style={{ color: LEVEL_COLOR[entry.level] }}>{formatLevel(entry.level)} </span>
            <span style={{ color: 'var(--text-muted)' }}>{formatSource(entry.source)} </span>
            {entry.message}
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <Button size="small" variant="secondary" onClick={() => copyWithToast(entries.map(formatEntry).join('\n') || 'Nothing logged yet.')}>
          Copy logs
        </Button>
        <Button
          size="small"
          variant="secondary"
          onClick={async () => {
            pluginLog.clear();
            if (!IS_WEB) await Native.clearLogs();
            refresh.current();
          }}
        >
          Clear logs
        </Button>
      </div>
    </>
  );
}
