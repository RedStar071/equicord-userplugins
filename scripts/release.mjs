// Opens the release pull request: bumps each plugin with cliff-jumper on a release/ branch and commits it.
// Tags and GitHub releases come later, from .github/workflows/release.yml once the pull request merges.
// Usage: pnpm release [plugin...] [--dry-run] [--no-push]
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { localPlugins, REPO_ROOT } from '../cli/src/equicord.mjs';
import { CliError } from '../cli/src/errors.mjs';
import {
  BASE_BRANCH,
  countUnreleasedCommits,
  extractChangelogSection,
  parseBumpedVersion,
  parseReleaseArgs,
  planRelease,
  RELEASE_USAGE,
  releaseBody,
  releaseBranchName,
  releaseTag,
  releaseTitle,
  setMarkedVersion,
  versionFiles
} from './lib/release.mjs';

/** @typedef {import('./lib/release.mjs').PluginVersion} PluginVersion */

const CLIFF_JUMPER = fileURLToPath(import.meta.resolve('@favware/cliff-jumper/dist/cli.js'));
const GIT_CLIFF = fileURLToPath(import.meta.resolve('git-cliff/cli'));
// Only bump package.json and write CHANGELOG.md: this script commits, CI tags and publishes
const CLIFF_JUMPER_FLAGS = ['--skip-tag', '--no-push-tag', '--no-github-release', '--no-skip-changelog'];

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [options]
 */
const capture = (command, args, { cwd = REPO_ROOT, env = process.env } = {}) =>
  execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv }} [options]
 */
const run = (command, args, { cwd = REPO_ROOT, env = process.env } = {}) => {
  execFileSync(command, args, { cwd, env, stdio: 'inherit' });
};

const pluginDir = (/** @type {string} */ plugin) => join(REPO_ROOT, 'plugins', plugin);
const readManifest = (/** @type {string} */ plugin) => JSON.parse(readFileSync(join(pluginDir(plugin), 'package.json'), 'utf8'));

/**
 * cliff-jumper and git-cliff read the GitHub API for pull request links, and cliff-jumper refuses to run without a
 * token, so reuse the `gh` login when no token is set. It goes through the environment, never the command line.
 * @param {NodeJS.ProcessEnv} env
 */
function gitHubToken(env) {
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  if (token) return token;
  try {
    return capture('gh', ['auth', 'token']);
  } catch {
    throw new CliError('No GitHub token: run `gh auth login`, or set GITHUB_TOKEN.');
  }
}

/**
 * @param {string} plugin
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 */
const gitCliff = (plugin, args, env) =>
  capture(
    process.execPath,
    [GIT_CLIFF, '--config', 'cliff.toml', '--repository', REPO_ROOT, '--include-path', `plugins/${plugin}/*`, '--unreleased', ...args],
    {
      cwd: pluginDir(plugin),
      env
    }
  );

/**
 * Runs cliff-jumper in the plugin folder. Its errors print the whole git-cliff command line, token included, so the
 * output is captured and the token masked before anything is shown.
 * @param {string} plugin
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 */
function cliffJumper(plugin, args, env) {
  const result = spawnSync(process.execPath, [CLIFF_JUMPER, ...CLIFF_JUMPER_FLAGS, ...args], { cwd: pluginDir(plugin), env, encoding: 'utf8' });
  const token = env.GITHUB_TOKEN;
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
  return { ok: result.status === 0, output: token ? output.replaceAll(token, '***') : output };
}

/**
 * @param {string} plugin
 * @param {NodeJS.ProcessEnv} env
 */
function nextVersion(plugin, env) {
  const { ok, output } = cliffJumper(plugin, ['--dry-run'], env);
  const version = ok ? parseBumpedVersion(output) : undefined;
  if (!version) throw new CliError(`cliff-jumper --dry-run failed for ${plugin}:\n${output}`);
  return version;
}

/** @param {string} branch */
function branchExists(branch) {
  const local = spawnSync('git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: REPO_ROOT }).status === 0;
  return local || capture('git', ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]) !== '';
}

/**
 * Bumps one plugin on the release branch and commits it, with the hooks, as `chore(<plugin>): release <version>`.
 * @param {PluginVersion} planned
 * @param {NodeJS.ProcessEnv} env
 */
function bumpPlugin({ plugin, version: planned }, env) {
  const dir = pluginDir(plugin);
  // With --skip-tag cliff-jumper doesn't create a missing changelog, and git-cliff can't prepend to one
  const changelog = join(dir, 'CHANGELOG.md');
  if (!existsSync(changelog)) writeFileSync(changelog, '');
  const { ok, output } = cliffJumper(plugin, [], env);
  if (!ok) throw new CliError(`cliff-jumper failed for ${plugin}:\n${output}`);
  console.log(output);

  const manifest = readManifest(plugin);
  const version = String(manifest.version);
  if (version !== planned) throw new CliError(`cliff-jumper bumped ${plugin} to ${version}, but the dry run said ${planned}.`);

  const files = versionFiles(manifest);
  for (const file of files) {
    const path = join(dir, file);
    writeFileSync(path, setMarkedVersion(readFileSync(path, 'utf8'), version, `plugins/${plugin}/${file}`));
  }

  run('git', ['add', '--', ...['package.json', 'CHANGELOG.md', ...files].map((file) => `plugins/${plugin}/${file}`)]);
  run('git', ['commit', '--message', `chore(${plugin}): release ${version}`]);
}

/** @param {string[]} argv */
async function main(argv) {
  const args = parseReleaseArgs(argv);
  if (args.help) {
    console.log(RELEASE_USAGE);
    return;
  }

  const env = { ...process.env, GITHUB_TOKEN: gitHubToken(process.env), NO_COLOR: '1' };

  if (!args.dryRun && capture('git', ['status', '--porcelain']) !== '') {
    throw new CliError('The working tree has uncommitted changes. Commit or stash them first.');
  }
  // Tags decide where each changelog starts, so make sure the local ones are current
  try {
    capture('git', ['fetch', '--tags', 'origin', BASE_BRANCH]);
  } catch (error) {
    if (!args.dryRun) throw new CliError(`git fetch origin ${BASE_BRANCH} failed.`, { cause: error });
    console.warn(`Could not fetch origin ${BASE_BRANCH}, using the local tags.`);
  }
  if (!args.dryRun && capture('git', ['rev-parse', 'HEAD']) !== capture('git', ['rev-parse', `origin/${BASE_BRANCH}`])) {
    throw new CliError(`Release from an up-to-date ${BASE_BRANCH}: git switch ${BASE_BRANCH} && git pull`);
  }

  const { release, skipped } = planRelease({
    requested: args.plugins,
    available: [...localPlugins(REPO_ROOT).keys()],
    countCommits: (plugin) => countUnreleasedCommits(gitCliff(plugin, ['--context'], env))
  });
  if (skipped.length > 0) console.log(`No releasable commits: ${skipped.join(', ')}`);
  if (release.length === 0) {
    console.log('Nothing to release.');
    return;
  }

  /** @type {PluginVersion[]} */
  const plan = release.map((plugin) => ({ plugin, version: nextVersion(plugin, env) }));
  const branch = releaseBranchName(plan, new Date());
  const title = releaseTitle(plan);

  if (args.dryRun) {
    const preview = plan.map((entry) => {
      const changelog = gitCliff(entry.plugin, ['--tag', releaseTag(entry)], env);
      return { ...entry, section: extractChangelogSection(changelog, entry.version) ?? '' };
    });
    console.log(`Would release on branch ${branch}, in the pull request "${title}":\n`);
    for (const { plugin, version } of plan) console.log(`  ${plugin}: ${readManifest(plugin).version} -> ${version}`);
    console.log(`\n${releaseBody(preview)}`);
    return;
  }

  if (branchExists(branch)) throw new CliError(`Branch ${branch} already exists. Delete it or merge its pull request first.`);
  run('git', ['switch', '--create', branch]);
  try {
    for (const entry of plan) bumpPlugin(entry, env);
  } catch (error) {
    console.error(`\nThe release stopped half way. To start over: git switch ${BASE_BRANCH} && git branch -D ${branch}`);
    throw error;
  }

  const body = releaseBody(
    plan.map((entry) => ({
      ...entry,
      section: extractChangelogSection(readFileSync(join(pluginDir(entry.plugin), 'CHANGELOG.md'), 'utf8'), entry.version) ?? ''
    }))
  );

  if (!args.push) {
    console.log(
      `\nCommitted on ${branch}. To open the pull request:\n  git push --set-upstream origin ${branch}\n  gh pr create --base ${BASE_BRANCH} --title "${title}"`
    );
    return;
  }

  run('git', ['push', '--set-upstream', 'origin', branch]);
  const temp = mkdtempSync(join(tmpdir(), 'release-'));
  try {
    const bodyFile = join(temp, 'body.md');
    writeFileSync(bodyFile, body);
    run('gh', ['pr', 'create', '--base', BASE_BRANCH, '--head', branch, '--title', title, '--body-file', bodyFile]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof CliError ? error.message : error);
  process.exitCode = 1;
}
