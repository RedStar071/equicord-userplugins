// Everything that touches an Equicord checkout: finding it, cloning it, and writing plugins into src/userplugins.
// scripts/equicord.mjs uses this too, so it must stay free of dependencies: CI runs it before `pnpm install`.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

import { CliError } from './errors.mjs';
import { isPluginName } from './releases.mjs';

/**
 * @typedef {import('./zip.mjs').ZipFile} ZipFile
 * @typedef {{ plugin: string, version: string, source: 'release' | 'local' }} InstallRecord
 * @typedef {{ plugin: string, version: string, src: string }} LocalPlugin
 * @typedef {(command: string, args: string[], cwd: string) => void} Run
 */

export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
export const EQUICORD_GIT_URL = 'https://github.com/Equicord/Equicord';
// Equicord skips dotfiles in userplugins, so this record never reaches the build
export const RECORD_FILE = '.equicord-userplugins.json';

/**
 * Where the Equicord checkout is: the explicit option, then EQUICORD_DIR, then `.equicord/` in this repository.
 * @param {{ option?: string, env: NodeJS.ProcessEnv, cwd: string }} options
 */
export const resolveEquicordDir = ({ option, env, cwd }) => resolve(cwd, option ?? env.EQUICORD_DIR ?? resolve(REPO_ROOT, '.equicord'));

/** @param {string} equicord */
export const userpluginsDir = (equicord) => join(equicord, 'src', 'userplugins');

/** @param {string} equicord */
export const isEquicordCheckout = (equicord) => existsSync(join(equicord, 'src', 'Vencord.ts'));

/** @param {string} equicord */
export function assertEquicordCheckout(equicord) {
  if (!isEquicordCheckout(equicord)) {
    throw new CliError(`No Equicord checkout at ${equicord}. Pass --setup to clone it, or point --equicord-dir or EQUICORD_DIR at your clone.`);
  }
}

/** @type {Run} */
export const runCommand = (command, args, cwd) => {
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
};

/**
 * @param {string} equicord
 * @param {Run} run
 */
export function cloneEquicord(equicord, run) {
  if (existsSync(equicord) && readdirSync(equicord).length > 0) {
    throw new CliError(`${equicord} exists but isn't an Equicord checkout. Remove it or pick another --equicord-dir.`);
  }
  mkdirSync(dirname(equicord), { recursive: true });
  run('git', ['clone', '--depth', '1', EQUICORD_GIT_URL, equicord], dirname(equicord));
}

/**
 * @param {string} equicord
 * @param {Run} run
 */
export const installEquicordDependencies = (equicord, run) => run('pnpm', ['install', '--frozen-lockfile'], equicord);

/**
 * Plugins in this clone: every folder of plugins/ with a src/ inside.
 * @param {string} [root]
 * @returns {Map<string, LocalPlugin>}
 */
export function localPlugins(root = REPO_ROOT) {
  const pluginsDir = join(root, 'plugins');
  /** @type {Map<string, LocalPlugin>} */
  const plugins = new Map();
  if (!existsSync(pluginsDir)) return plugins;
  const entries = readdirSync(pluginsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const src = join(pluginsDir, entry.name, 'src');
    if (!entry.isDirectory() || !isPluginName(entry.name) || !existsSync(src)) continue;
    const manifest = join(pluginsDir, entry.name, 'package.json');
    const version = existsSync(manifest) ? String(JSON.parse(readFileSync(manifest, 'utf8')).version ?? '') : '';
    plugins.set(entry.name, { plugin: entry.name, version, src });
  }
  return plugins;
}

/**
 * Plugins in the checkout's userplugins folder, with what this CLI recorded about them when it installed them.
 * @param {string} equicord
 * @returns {Map<string, InstallRecord | undefined>}
 */
export function installedPlugins(equicord) {
  const dir = userpluginsDir(equicord);
  /** @type {Map<string, InstallRecord | undefined>} */
  const installed = new Map();
  if (!existsSync(dir)) return installed;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('_')) continue;
    const pluginDir = join(dir, entry.name);
    if (!existsSync(join(pluginDir, 'index.ts')) && !existsSync(join(pluginDir, 'index.tsx'))) continue;
    installed.set(entry.name, readRecord(pluginDir));
  }
  return installed;
}

/**
 * @param {string} pluginDir
 * @returns {InstallRecord | undefined}
 */
function readRecord(pluginDir) {
  try {
    return JSON.parse(readFileSync(join(pluginDir, RECORD_FILE), 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * @param {string} equicord
 * @param {string} plugin
 */
function pluginTarget(equicord, plugin) {
  if (!isPluginName(plugin)) throw new CliError(`"${plugin}" isn't a valid plugin name.`);
  return join(userpluginsDir(equicord), plugin);
}

/**
 * Strips the `<plugin>/` folder that release zips wrap their files in, and checks that the plugin has an entry point.
 * @param {ZipFile[]} files
 * @param {string} plugin
 * @returns {ZipFile[]}
 */
export function pluginFilesFromArchive(files, plugin) {
  const prefix = `${plugin}/`;
  const outside = files.find((file) => !file.path.startsWith(prefix));
  if (outside) throw new CliError(`${plugin}.zip has "${outside.path}" outside the ${plugin}/ folder.`);
  const stripped = files.map((file) => ({ path: file.path.slice(prefix.length), data: file.data }));
  if (!stripped.some((file) => file.path === 'index.ts' || file.path === 'index.tsx')) {
    throw new CliError(`${plugin}.zip has no ${plugin}/index.ts or ${plugin}/index.tsx.`);
  }
  return stripped;
}

/**
 * Replaces userplugins/<plugin> with the given files.
 * @param {string} equicord
 * @param {InstallRecord} record
 * @param {ZipFile[]} files paths relative to the plugin folder
 * @returns {string} the plugin folder
 */
export function writePlugin(equicord, record, files) {
  const target = pluginTarget(equicord, record.plugin);
  for (const file of files) {
    if (!resolve(target, file.path).startsWith(target + sep)) throw new CliError(`Refusing to write "${file.path}" outside ${target}.`);
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const file of files) {
    const path = resolve(target, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.data);
  }
  writeFileSync(join(target, RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
  return target;
}

/**
 * Replaces userplugins/<plugin> with a copy of plugins/<plugin>/src from this clone.
 * @param {string} equicord
 * @param {LocalPlugin} local
 * @returns {string} the plugin folder
 */
export function copyLocalPlugin(equicord, local) {
  const target = pluginTarget(equicord, local.plugin);
  rmSync(target, { recursive: true, force: true });
  cpSync(local.src, target, { recursive: true });
  /** @type {InstallRecord} */
  const record = { plugin: local.plugin, version: local.version, source: 'local' };
  writeFileSync(join(target, RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
  return target;
}

/**
 * @param {string} equicord
 * @param {string} plugin
 */
export function removePlugin(equicord, plugin) {
  const target = pluginTarget(equicord, plugin);
  rmSync(target, { recursive: true, force: true });
  return target;
}
