import { clip, createLog, formatEntry, mergeLogs } from '../src/log';

afterEach(() => {
  vi.useRealTimers();
});

describe('createLog', () => {
  test('keeps the newest entries, oldest first, once it reaches its cap', () => {
    const log = createLog('server', { cap: 3 });
    for (const n of [1, 2, 3, 4, 5]) log.info(`entry ${n}`);
    expect(log.list().map((e) => e.message)).toEqual(['entry 3', 'entry 4', 'entry 5']);
  });

  test('records level, source, and time', () => {
    vi.useFakeTimers({ now: 1_000 });
    const log = createLog('plugin');
    log.warn('slow');
    log.error('broken');
    expect(log.list()).toEqual([
      { time: 1_000, level: 'warn', source: 'plugin', message: 'slow' },
      { time: 1_000, level: 'error', source: 'plugin', message: 'broken' }
    ]);
  });

  test('clear empties the buffer', () => {
    const log = createLog('server');
    log.info('one');
    log.clear();
    expect(log.list()).toEqual([]);
  });

  test('passes each new entry to onAdd', () => {
    const onAdd = vi.fn();
    createLog('plugin', { onAdd }).error('broken');
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ level: 'error', message: 'broken' }));
  });
});

describe('mergeLogs', () => {
  test('orders entries from both sides by time and keeps ties in order', () => {
    const at = (time: number, message: string, source: 'server' | 'plugin') => ({ time, level: 'info' as const, source, message });
    const merged = mergeLogs([at(1, 'a', 'server'), at(3, 'c', 'server')], [at(2, 'b', 'plugin'), at(3, 'd', 'plugin')]);
    expect(merged.map((e) => e.message)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('formatEntry', () => {
  test('puts time, level, source, and message on one line', () => {
    const line = formatEntry({ time: Date.UTC(2026, 10, 28, 14, 5, 9), level: 'warn', source: 'server', message: 'POST ping → 401' });
    expect(line).toMatch(/^\S+ WARN  server POST ping → 401$/);
  });
});

describe('clip', () => {
  test.each([
    ['short', 'short'],
    ['x'.repeat(70), `${'x'.repeat(64)}…`]
  ])('clips %s', (input, expected) => {
    expect(clip(input)).toBe(expected);
  });
});
