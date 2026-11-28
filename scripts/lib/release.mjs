// The pure parts of releasing: picking plugins, naming the pull request, version files and changelog sections.
// scripts/release.mjs opens the release pull request, scripts/publish-releases.mjs tags and publishes after it merges.
// Kept free of dependencies like cli/: the release workflow runs it without `pnpm install`.
import { parseArgs } from 'node:util';
import { isAbsolute, posix, win32 } from 'node:path';

import { CliError } from '../../cli/src/errors.mjs';
import { isPluginName } from '../../cli/src/releases.mjs';

/**
 * @typedef {{ plugins: string[], dryRun: boolean, push: boolean, help: boolean }} ReleaseArgs
 * @typedef {{ plugin: string, version: string }} PluginVersion
 * @typedef {PluginVersion & { section: string }} PluginChangelog
 * @typedef {{ sha: string, version: string | undefined }} VersionCommit
 * @typedef {'unreleased' | 'create' | 'upload' | 'done'} PublishAction
 */

/** Lines carrying this comment in a declared version file get their version replaced on release. */
export const VERSION_MARKER = 'x-release-version';
export const BASE_BRANCH = 'main';

const SEMVER = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/;

export const RELEASE_USAGE = `Usage: pnpm release [plugin...] [options]

Opens a pull request that bumps each plugin's version and changelog. Merging it tags the
versions and publishes their GitHub releases with <plugin>.zip attached.

Without names, every plugin with releasable commits since its last tag is released.

Options:
  --dry-run   Show what would be released, change nothing
  --no-push   Commit on the release branch, but don't push it or open the pull request
  -h, --help  Show this help

Uses GITHUB_TOKEN or GH_TOKEN, else the token of \`gh auth login\`.`;

/**
 * @param {string[]} argv arguments after the script name
 * @returns {ReleaseArgs}
 */
export function parseReleaseArgs(argv) {
  /** @type {ReturnType<typeof parse>} */
  let parsed;
  try {
    parsed = parse(argv);
  } catch (error) {
    throw new CliError(`${error instanceof Error ? error.message : String(error)}\n\n${RELEASE_USAGE}`);
  }
  const { values, positionals } = parsed;
  for (const name of positionals) {
    if (!isPluginName(name)) throw new CliError(`"${name}" isn't a plugin folder name. Plugin folders are camelCase, like agentBridge.`);
  }
  return {
    plugins: [...new Set(positionals)],
    dryRun: values['dry-run'] ?? false,
    push: !(values['no-push'] ?? false),
    help: values.help ?? false
  };
}

/** @param {string[]} args */
const parse = (args) =>
  parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      'dry-run': { type: 'boolean' },
      'no-push': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    }
  });

/**
 * Picks the plugins to release. Named plugins must exist and have releasable commits, without names every plugin
 * that has some is picked.
 * @param {{ requested: string[], available: string[], countCommits: (plugin: string) => number }} options
 * @returns {{ release: string[], skipped: string[] }}
 */
export function planRelease({ requested, available, countCommits }) {
  const unknown = requested.filter((plugin) => !available.includes(plugin));
  if (unknown.length > 0) {
    throw new CliError(`Unknown plugin${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')}. Plugins: ${available.join(', ') || 'none'}.`);
  }

  const candidates = requested.length > 0 ? requested : available;
  /** @type {string[]} */
  const release = [];
  /** @type {string[]} */
  const skipped = [];
  for (const plugin of candidates) (countCommits(plugin) > 0 ? release : skipped).push(plugin);

  if (requested.length > 0 && skipped.length > 0) {
    throw new CliError(`Nothing to release for ${skipped.join(', ')}: no commits since the last tag would show in the changelog.`);
  }
  return { release, skipped };
}

/**
 * Counts the commits of unreleased changelog sections in `git-cliff --context` output. git-cliff already dropped
 * the commits its config skips, such as chore and ci, so these are the ones a release would list.
 * @param {string} context
 */
export function countUnreleasedCommits(context) {
  const releases = JSON.parse(context);
  if (!Array.isArray(releases)) throw new CliError('git-cliff --context did not print a list of releases.');
  return releases.filter((release) => !release?.version).reduce((total, release) => total + (release.commits?.length ?? 0), 0);
}

/**
 * Reads the version cliff-jumper would bump to from its `--dry-run` output, as in `📦 Bumped agentBridge@0.2.0`.
 * @param {string} output
 * @returns {string | undefined}
 */
export function parseBumpedVersion(output) {
  // oxlint-disable-next-line no-control-regex
  const plain = output.replaceAll(/\u001b\[[0-9;]*m/g, '');
  const matches = [...plain.matchAll(new RegExp(`Bumped \\S*@(${SEMVER.source})`, 'g'))];
  return matches.at(-1)?.[1];
}

/**
 * The files besides package.json that carry the version, from `release.versionFiles` in the plugin's package.json.
 * Paths are relative to the plugin folder and must stay inside it.
 * @param {unknown} manifest the parsed package.json
 * @returns {string[]}
 */
export function versionFiles(manifest) {
  const files = /** @type {{ release?: { versionFiles?: unknown } }} */ (manifest)?.release?.versionFiles;
  if (files === undefined) return [];
  if (!Array.isArray(files) || !files.every((file) => typeof file === 'string')) {
    throw new CliError('release.versionFiles in package.json must be a list of paths.');
  }
  return files.map((file) => {
    const normalized = posix.normalize(file.replaceAll('\\', '/'));
    if (isAbsolute(file) || win32.isAbsolute(file) || normalized === '..' || normalized.startsWith('../')) {
      throw new CliError(`release.versionFiles entry "${file}" must be a path inside the plugin folder.`);
    }
    return normalized;
  });
}

/**
 * Replaces the version on every line that carries the `x-release-version` comment.
 * @param {string} content
 * @param {string} version
 * @param {string} file shown in errors
 */
export function setMarkedVersion(content, version, file) {
  let marked = 0;
  const lines = content.split('\n').map((line, index) => {
    if (!line.includes(VERSION_MARKER)) return line;
    marked++;
    if (!SEMVER.test(line)) throw new CliError(`${file}:${index + 1} has the ${VERSION_MARKER} comment but no version to replace.`);
    return line.replace(SEMVER, version);
  });
  if (marked === 0) throw new CliError(`${file} is listed in release.versionFiles but no line has the ${VERSION_MARKER} comment.`);
  return lines.join('\n');
}

/**
 * The changelog section of one version, without its heading: everything between its `# [agentBridge@0.2.0]` (or
 * `# [0.2.0]`) heading and the next `# [`.
 * @param {string} changelog
 * @param {string} version
 * @returns {string | undefined} undefined when the changelog has no section for the version
 */
export function extractChangelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const heading = new RegExp(`^# \\[(?:[^\\]@]+@)?${version.replaceAll('.', '\\.')}\\]`);
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return undefined;
  const end = lines.findIndex((line, index) => index > start && line.startsWith('# ['));
  return lines
    .slice(start + 1, end === -1 ? undefined : end)
    .join('\n')
    .trim();
}

/** @param {PluginVersion} release */
export const releaseTag = ({ plugin, version }) => `${plugin}@${version}`;

/**
 * @param {PluginVersion[]} releases
 * @param {Date} date
 */
export const releaseBranchName = (releases, date) =>
  releases.length === 1 ? `release/${releaseTag(releases[0])}` : `release/${date.toISOString().slice(0, 10)}`;

/** @param {PluginVersion[]} releases */
export const releaseTitle = (releases) => `chore(release): ${releases.map(releaseTag).join(', ')}`;

/**
 * The pull request body: each plugin's changelog section under its tag, headings moved one level down.
 * @param {PluginChangelog[]} releases
 */
export function releaseBody(releases) {
  const sections = releases.map(
    (release) => `## ${releaseTag(release)}\n\n${release.section.replaceAll(/^(#{1,5}) /gm, '#$1 ') || '_No changelog entries._'}`
  );
  return [
    'Bumps the version and changelog of each plugin below.',
    '',
    'Merging this pull request runs the release workflow, which tags each version and publishes its GitHub release with `<plugin>.zip` attached.',
    '',
    ...sections.flatMap((section) => [section, ''])
  ].join('\n');
}

/**
 * The commit that set the current version: the oldest of the newest run of package.json commits that all have it.
 * The tag goes there, so a rerun after later commits still tags the release commit.
 * @param {VersionCommit[]} history commits that touched package.json, newest first
 * @param {string} version
 * @returns {string | undefined}
 */
export function releaseCommit(history, version) {
  /** @type {string | undefined} */
  let sha;
  for (const commit of history) {
    if (commit.version !== version) break;
    sha = commit.sha;
  }
  return sha;
}

/**
 * What the release workflow does for a plugin version. Versions without a changelog section never went through
 * `pnpm release`, such as a new plugin's 0.0.0, so they stay unreleased.
 * @param {{ plugin: string, notes: string | undefined, release: { assets: string[] } | undefined }} state
 * @returns {PublishAction}
 */
export function publishAction({ plugin, notes, release }) {
  if (notes === undefined) return 'unreleased';
  if (!release) return 'create';
  return release.assets.includes(`${plugin}.zip`) ? 'done' : 'upload';
}
