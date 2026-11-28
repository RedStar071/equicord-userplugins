// Links the plugins of this monorepo into an Equicord checkout so they can be typechecked and built for real.
// Usage: node scripts/equicord.mjs <setup|sync|check> [plugin...]
// Without plugin names, every folder in plugins/ is used.
// Set EQUICORD_DIR to use your own Equicord clone instead of `.equicord/`.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pluginsDir = resolve(root, 'plugins');
const equicord = resolve(process.env.EQUICORD_DIR ?? resolve(root, '.equicord'));
const userplugins = resolve(equicord, 'src', 'userplugins');
const shell = process.platform === 'win32';

const run = (command, args, cwd = equicord) => execFileSync(command, args, { cwd, stdio: 'inherit', shell });

function selectedPlugins() {
  const available = readdirSync(pluginsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(resolve(pluginsDir, entry.name, 'src')))
    .map((entry) => entry.name);
  const requested = process.argv.slice(3);
  const unknown = requested.filter((name) => !available.includes(name));
  if (unknown.length > 0) {
    console.error(`Unknown plugin: ${unknown.join(', ')}. Available: ${available.join(', ')}.`);
    process.exit(1);
  }
  return requested.length > 0 ? requested : available;
}

function setup() {
  if (!existsSync(equicord)) run('git', ['clone', '--depth', '1', 'https://github.com/Equicord/Equicord', equicord], root);
  run('pnpm', ['install', '--frozen-lockfile']);
}

function sync() {
  if (!existsSync(resolve(equicord, 'src', 'Vencord.ts'))) {
    console.error(`No Equicord checkout at ${equicord}. Run \`pnpm equicord:setup\` or set EQUICORD_DIR.`);
    process.exit(1);
  }
  const plugins = selectedPlugins();
  for (const name of plugins) {
    const target = resolve(userplugins, name);
    rmSync(target, { recursive: true, force: true });
    cpSync(resolve(pluginsDir, name, 'src'), target, { recursive: true });
    console.log(`Copied ${name} to ${target}`);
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
  run('pnpm', ['run', 'build']);
}

const commands = { setup, sync, check };
const command = commands[process.argv[2]];
if (!command) {
  console.error(`Usage: node scripts/equicord.mjs <${Object.keys(commands).join('|')}> [plugin...]`);
  process.exit(1);
}
command();
