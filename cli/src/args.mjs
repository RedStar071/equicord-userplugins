import { parseArgs } from 'node:util';

import { CliError } from './errors.mjs';

/**
 * @typedef {'list' | 'install' | 'update' | 'remove' | 'help'} Command
 * @typedef {'release' | 'local'} Source
 * @typedef {{
 *   command: Command,
 *   plugins: string[],
 *   equicordDir?: string,
 *   source: Source,
 *   setup: boolean,
 *   build: boolean,
 *   inject: boolean,
 *   yes: boolean
 * }} CliArgs
 */

export const USAGE = `Usage: equicord-userplugins <command> [plugin...] [options]

Commands:
  list                 Show the plugins you can install and which ones are installed
  install [plugin...]  Install plugins, all of them (or a pick, in a terminal) without names
  update [plugin...]   Reinstall installed plugins that have a newer release
  remove <plugin...>   Delete plugins from Equicord's userplugins folder

Options:
  --equicord-dir <path>  Equicord source checkout (default: EQUICORD_DIR, else .equicord/ in this repository)
  -s, --source <source>  "release" downloads the latest GitHub release (default), "local" copies plugins/ from this clone
      --setup            Clone Equicord and install its dependencies if the checkout is missing
      --build            Run Equicord's \`pnpm build\` afterwards
      --inject           Run \`pnpm build\` then \`pnpm inject\` to patch the Discord client
  -y, --yes              Don't ask anything: install every plugin, remove without confirming
  -h, --help             Show this help

Set GITHUB_TOKEN to raise the GitHub API rate limit.`;

/** @type {readonly Command[]} */
const COMMANDS = ['list', 'install', 'update', 'remove', 'help'];
/** @type {readonly Source[]} */
const SOURCES = ['release', 'local'];

/**
 * @param {string[]} argv arguments after the script name
 * @returns {CliArgs}
 */
export function parseCliArgs(argv) {
  /** @type {ReturnType<typeof parse>} */
  let parsed;
  try {
    parsed = parse(argv);
  } catch (error) {
    throw new CliError(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  const [name, ...plugins] = positionals;

  const command = values.help || name === undefined ? 'help' : /** @type {Command} */ (name);
  if (!COMMANDS.includes(command)) throw new CliError(`Unknown command "${name}".\n\n${USAGE}`);

  const source = /** @type {Source} */ (values.source ?? 'release');
  if (!SOURCES.includes(source)) throw new CliError(`--source must be "release" or "local", not "${values.source}".`);
  if (command === 'remove' && plugins.length === 0) throw new CliError('Name the plugins to remove, for example `remove agentBridge`.');
  if (command === 'list' && plugins.length > 0) throw new CliError('`list` takes no plugin names.');

  return {
    command,
    plugins: [...new Set(plugins)],
    equicordDir: values['equicord-dir'],
    source,
    setup: values.setup ?? false,
    // Injecting an old build would be pointless, so --inject builds first
    build: (values.build ?? false) || (values.inject ?? false),
    inject: values.inject ?? false,
    yes: values.yes ?? false
  };
}

/** @param {string[]} args */
const parse = (args) =>
  parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      'equicord-dir': { type: 'string' },
      source: { type: 'string', short: 's' },
      setup: { type: 'boolean' },
      build: { type: 'boolean' },
      inject: { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      help: { type: 'boolean', short: 'h' }
    }
  });

/**
 * Reads an interactive pick such as `1, 3` or `agentBridge`. An empty answer picks everything.
 * @param {string} answer
 * @param {string[]} choices
 * @returns {string[]}
 */
export function parseSelection(answer, choices) {
  const tokens = answer.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0) return [...choices];
  const picked = tokens.map((token) => {
    const choice = /^\d+$/.test(token) ? choices[Number(token) - 1] : choices.find((candidate) => candidate === token);
    if (choice === undefined) throw new CliError(`"${token}" isn't one of the listed plugins.`);
    return choice;
  });
  return [...new Set(picked)];
}
