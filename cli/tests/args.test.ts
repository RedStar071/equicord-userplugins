import { parseCliArgs, parseSelection } from '../src/args.mjs';

describe('parseCliArgs', () => {
  test('reads a command, plugins and options', () => {
    expect(parseCliArgs(['install', 'agentBridge', 'agentBridge', '--equicord-dir', '../Equicord', '-s', 'local', '--setup', '-y'])).toEqual({
      command: 'install',
      plugins: ['agentBridge'],
      equicordDir: '../Equicord',
      source: 'local',
      setup: true,
      build: false,
      inject: false,
      yes: true
    });
  });

  test('defaults to releases', () => {
    expect(parseCliArgs(['update'])).toMatchObject({ command: 'update', plugins: [], source: 'release', build: false });
  });

  test('--inject builds first', () => {
    expect(parseCliArgs(['install', '--inject'])).toMatchObject({ build: true, inject: true });
  });

  test.each([[[]], [['--help']], [['install', '-h']]])('%j asks for help', (argv) => {
    expect(parseCliArgs(argv).command).toBe('help');
  });

  test.each([
    [['uninstall'], 'Unknown command "uninstall"'],
    [['install', '--force'], "Unknown option '--force'"],
    [['install', '--source', 'npm'], '--source must be "release" or "local", not "npm"'],
    [['remove'], 'Name the plugins to remove'],
    [['list', 'agentBridge'], '`list` takes no plugin names']
  ])('%j is rejected', (argv, message) => {
    expect(() => parseCliArgs(argv)).toThrow(message);
  });
});

describe('parseSelection', () => {
  const choices = ['agentBridge', 'messageLogger', 'zeta'];

  test.each([
    ['', choices],
    ['  ', choices],
    ['1, 3', ['agentBridge', 'zeta']],
    ['messageLogger 2', ['messageLogger']]
  ])('%j', (answer, expected) => {
    expect(parseSelection(answer, choices)).toEqual(expected);
  });

  test.each(['4', '0', 'nope'])('rejects %j', (answer) => {
    expect(() => parseSelection(answer, choices)).toThrow(`"${answer}" isn't one of the listed plugins.`);
  });
});
