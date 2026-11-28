import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { parseCliArgs, parseSelection, USAGE } from './args.mjs';
import {
  assertEquicordCheckout,
  cloneEquicord,
  copyLocalPlugin,
  installEquicordDependencies,
  installedPlugins,
  isEquicordCheckout,
  localPlugins,
  pluginFilesFromArchive,
  REPO_ROOT,
  removePlugin,
  resolveEquicordDir,
  writePlugin
} from './equicord.mjs';
import { CliError } from './errors.mjs';
import { downloadRelease, fetchReleases, isPluginName, latestReleases } from './releases.mjs';
import { readZip } from './zip.mjs';

/**
 * @typedef {import('./args.mjs').CliArgs} CliArgs
 * @typedef {import('./equicord.mjs').Run} Run
 * @typedef {import('./equicord.mjs').InstallRecord} InstallRecord
 * @typedef {import('./releases.mjs').Fetch} Fetch
 * @typedef {{ plugin: string, version: string, install: (equicord: string) => Promise<string> }} Available
 * @typedef {{
 *   env: NodeJS.ProcessEnv,
 *   cwd: string,
 *   fetch: Fetch,
 *   run: Run,
 *   stdout: (line: string) => void,
 *   stderr: (line: string) => void,
 *   prompt?: (question: string) => Promise<string>,
 *   root?: string
 * }} Io
 */

/**
 * Runs the CLI and returns its exit code. Every side effect goes through `io`, so tests can drive it.
 * @param {string[]} argv
 * @param {Io} io
 * @returns {Promise<number>}
 */
export async function main(argv, io) {
  try {
    const args = parseCliArgs(argv);
    if (args.command === 'help') {
      io.stdout(USAGE);
      return 0;
    }
    const equicord = resolveEquicordDir({ option: args.equicordDir, env: io.env, cwd: io.cwd });
    await commands[args.command](args, equicord, io);
    return 0;
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    io.stderr(error.message);
    return 1;
  }
}

/** @type {Record<Exclude<CliArgs['command'], 'help'>, (args: CliArgs, equicord: string, io: Io) => Promise<void>>} */
const commands = {
  async list(args, equicord, io) {
    const available = await availablePlugins(args, io);
    const checkout = isEquicordCheckout(equicord);
    const installed = checkout ? installedPlugins(equicord) : new Map();
    if (available.size === 0) {
      io.stdout(args.source === 'release' ? 'No plugin has a release yet. Try --source local from a clone.' : 'No plugins in this clone.');
    } else {
      const rows = [...available.values()].map(({ plugin, version }) => {
        const record = installed.get(plugin);
        const state = installed.has(plugin) ? (record ? `${record.version || '?'} (${record.source})` : 'yes') : '-';
        return [plugin, version || '?', state];
      });
      io.stdout(table([['Plugin', args.source === 'release' ? 'Latest release' : 'Local version', 'Installed'], ...rows]));
    }
    io.stdout(checkout ? `\nEquicord checkout: ${equicord}` : `\nNo Equicord checkout at ${equicord}.`);
  },

  async install(args, equicord, io) {
    prepareCheckout(args, equicord, io);
    const available = await availablePlugins(args, io);
    if (available.size === 0)
      throw new CliError(args.source === 'release' ? 'No plugin has a release yet. Try --source local from a clone.' : 'No plugins in this clone.');

    const names = args.plugins.length > 0 ? knownPlugins(args.plugins, available) : await pickPlugins(args, [...available.keys()], io);
    for (const name of names) await installOne(/** @type {Available} */ (available.get(name)), args, equicord, io);
    finish(args, equicord, io, names.length > 0);
  },

  async update(args, equicord, io) {
    assertEquicordCheckout(equicord);
    const installed = installedPlugins(equicord);
    const available = await availablePlugins(args, io);
    for (const name of args.plugins) {
      if (!isPluginName(name) || !installed.has(name)) throw new CliError(`${name} isn't installed in ${equicord}.`);
    }
    const names = args.plugins.length > 0 ? knownPlugins(args.plugins, available) : [...available.keys()].filter((name) => installed.has(name));
    if (names.length === 0) {
      io.stdout('Nothing to update: none of these plugins is installed.');
      return;
    }

    let changed = 0;
    for (const name of names) {
      const latest = /** @type {Available} */ (available.get(name));
      const record = installed.get(name);
      if (args.source === 'release' && record?.source === 'release' && record.version === latest.version) {
        io.stdout(`${name} ${latest.version} is up to date.`);
        continue;
      }
      await installOne(latest, args, equicord, io);
      changed++;
    }
    finish(args, equicord, io, changed > 0);
  },

  async remove(args, equicord, io) {
    assertEquicordCheckout(equicord);
    const installed = installedPlugins(equicord);
    const local = localPlugins(io.root ?? REPO_ROOT);
    for (const name of args.plugins) {
      if (!isPluginName(name) || !installed.has(name)) throw new CliError(`${name} isn't installed in ${equicord}.`);
      // Don't delete someone else's userplugin over a typo: only remove what came from this repository
      if (!installed.get(name) && !local.has(name)) throw new CliError(`${name} wasn't installed from this repository, remove it by hand.`);
    }
    if (!args.yes && io.prompt) {
      const answer = await io.prompt(`Remove ${args.plugins.join(', ')} from ${equicord}? [y/N] `);
      if (!/^y(es)?$/i.test(answer.trim())) {
        io.stdout('Nothing removed.');
        return;
      }
    }
    for (const name of args.plugins) io.stdout(`Removed ${name} from ${removePlugin(equicord, name)}`);
    finish(args, equicord, io, true);
  }
};

/**
 * @param {CliArgs} args
 * @param {Io} io
 * @returns {Promise<Map<string, Available>>}
 */
async function availablePlugins(args, io) {
  /** @type {Map<string, Available>} */
  const available = new Map();
  if (args.source === 'local') {
    for (const local of localPlugins(io.root ?? REPO_ROOT).values()) {
      available.set(local.plugin, { plugin: local.plugin, version: local.version, install: async (equicord) => copyLocalPlugin(equicord, local) });
    }
    return available;
  }

  const releases = latestReleases(await fetchReleases({ fetch: io.fetch, token: io.env.GITHUB_TOKEN || undefined }));
  for (const release of releases.values()) {
    available.set(release.plugin, {
      plugin: release.plugin,
      version: release.version,
      install: async (equicord) => {
        const files = pluginFilesFromArchive(readZip(await downloadRelease({ fetch: io.fetch, release })), release.plugin);
        return writePlugin(equicord, { plugin: release.plugin, version: release.version, source: 'release' }, files);
      }
    });
  }
  return available;
}

/**
 * @param {string[]} names
 * @param {Map<string, Available>} available
 */
function knownPlugins(names, available) {
  const unknown = names.filter((name) => !available.has(name));
  if (unknown.length > 0) {
    const choices = available.size > 0 ? [...available.keys()].join(', ') : 'none';
    throw new CliError(`Unknown plugin: ${unknown.join(', ')}. Available: ${choices}.`);
  }
  return names;
}

/**
 * @param {CliArgs} args
 * @param {string[]} choices
 * @param {Io} io
 */
async function pickPlugins(args, choices, io) {
  if (args.yes || !io.prompt || choices.length === 1) return choices;
  io.stdout(choices.map((name, index) => `  ${index + 1}. ${name}`).join('\n'));
  return parseSelection(await io.prompt('Plugins to install (numbers or names, Enter for all): '), choices);
}

/**
 * @param {Available} plugin
 * @param {CliArgs} args
 * @param {string} equicord
 * @param {Io} io
 */
async function installOne(plugin, args, equicord, io) {
  const target = await plugin.install(equicord);
  io.stdout(`Installed ${plugin.plugin}${plugin.version ? ` ${plugin.version}` : ''} (${args.source}) to ${target}`);
}

/**
 * @param {CliArgs} args
 * @param {string} equicord
 * @param {Io} io
 */
function prepareCheckout(args, equicord, io) {
  if (!isEquicordCheckout(equicord)) {
    if (!args.setup) assertEquicordCheckout(equicord);
    io.stdout(`Cloning Equicord into ${equicord}`);
    step(() => cloneEquicord(equicord, io.run), 'git clone');
    if (!isEquicordCheckout(equicord)) throw new CliError(`The clone at ${equicord} has no src/Vencord.ts.`);
  }
  if (args.setup && !existsSync(join(equicord, 'node_modules'))) step(() => installEquicordDependencies(equicord, io.run), 'pnpm install');
}

/**
 * @param {CliArgs} args
 * @param {string} equicord
 * @param {Io} io
 * @param {boolean} changed
 */
function finish(args, equicord, io, changed) {
  if (!changed) return;
  if (!args.build) {
    io.stdout(`\nRebuild Equicord to load the change: run \`pnpm build\` in ${equicord} (or pass --build), then restart Discord.`);
    return;
  }
  step(() => io.run('pnpm', ['build'], equicord), 'pnpm build');
  if (args.inject) step(() => io.run('pnpm', ['inject'], equicord), 'pnpm inject');
  io.stdout(
    args.inject ? '\nDone. Restart Discord, then enable the plugins in Settings → Equicord → Plugins.' : '\nBuilt. Restart Discord to load it.'
  );
}

/**
 * Runs an external command and turns its failure into a readable error.
 * @param {() => void} action
 * @param {string} label
 */
function step(action, label) {
  try {
    action();
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError(`\`${label}\` failed${error instanceof Error ? `: ${error.message}` : ''}.`, { cause: error });
  }
}

/** @param {string[][]} rows */
function table(rows) {
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows
    .map((row) =>
      row
        .map((cell, column) => cell.padEnd(widths[column]))
        .join('  ')
        .trimEnd()
    )
    .join('\n');
}
