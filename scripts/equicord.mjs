// Links the plugins of this monorepo into an Equicord checkout so they can be typechecked and built for real.
// Usage: node scripts/equicord.mjs <setup|sync|check> [plugin...]
// Without plugin names, every folder in plugins/ is used.
// Set EQUICORD_DIR to use your own Equicord clone instead of `.equicord/`.
// To install plugins as a user, `pnpm userplugins` (cli/) does more: releases, updates, removal and building.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  cloneEquicord,
  copyLocalPlugin,
  installEquicordDependencies,
  isEquicordCheckout,
  localPlugins,
  resolveEquicordDir,
  runCommand
} from '../cli/src/equicord.mjs';

const equicord = resolveEquicordDir({ env: process.env, cwd: process.cwd() });

function selectedPlugins() {
  const available = localPlugins();
  const requested = process.argv.slice(3);
  const unknown = requested.filter((name) => !available.has(name));
  if (unknown.length > 0) {
    console.error(`Unknown plugin: ${unknown.join(', ')}. Available: ${[...available.keys()].join(', ')}.`);
    process.exit(1);
  }
  return requested.length > 0 ? requested : [...available.keys()];
}

function setup() {
  if (!existsSync(equicord)) cloneEquicord(equicord, runCommand);
  installEquicordDependencies(equicord, runCommand);
}

function sync() {
  if (!isEquicordCheckout(equicord)) {
    console.error(`No Equicord checkout at ${equicord}. Run \`pnpm equicord:setup\` or set EQUICORD_DIR.`);
    process.exit(1);
  }
  const available = localPlugins();
  const plugins = selectedPlugins();
  for (const name of plugins) {
    const plugin = available.get(name);
    if (plugin) console.log(`Copied ${name} to ${copyLocalPlugin(equicord, plugin)}`);
  }
  return plugins;
}

function check() {
  const plugins = sync();
  const tsc = resolve(equicord, 'node_modules', 'typescript', 'bin', 'tsc');
  const { stdout, stderr, status } = spawnSync(process.execPath, [tsc, '--noEmit'], { cwd: equicord, encoding: 'utf8' });
  const output = `${stdout}${stderr}`;
  const ours = output.split('\n').filter((line) => {
    const normalized = line.replaceAll('\\', '/');
    return plugins.some((name) => normalized.includes(`userplugins/${name}/`));
  });
  if (ours.length > 0) {
    console.error(ours.join('\n'));
    process.exit(1);
  }
  if (status !== 0 && !output.includes('error TS')) {
    console.error(output);
    process.exit(status ?? 1);
  }
  if (status !== 0) console.warn('Equicord itself has type errors outside these plugins, ignoring them.');
  console.log(`Typecheck passed for ${plugins.join(', ')}.`);
  runCommand('pnpm', ['run', 'build'], equicord);
}

const commands = { setup, sync, check };
const command = commands[process.argv[2]];
if (!command) {
  console.error(`Usage: node scripts/equicord.mjs <${Object.keys(commands).join('|')}> [plugin...]`);
  process.exit(1);
}
command();
