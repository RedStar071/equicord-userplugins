// Tags and publishes every plugin version that `pnpm release` merged but GitHub doesn't have yet.
// Runs in .github/workflows/release.yml on every push to main. Safe to rerun: done releases are skipped, a release
// without its archive gets it uploaded. Needs `gh` with GH_TOKEN, and the full Git history.
// Usage: node scripts/publish-releases.mjs [--dry-run]
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { localPlugins, REPO_ROOT } from '../cli/src/equicord.mjs';
import { CliError } from '../cli/src/errors.mjs';
import { parseTag } from '../cli/src/releases.mjs';
import { extractChangelogSection, publishAction, releaseCommit } from './lib/release.mjs';

/** @typedef {import('./lib/release.mjs').VersionCommit} VersionCommit */

/** @param {string[]} args */
const git = (args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * @param {string} sha
 * @param {string} path
 */
function showFile(sha, path) {
  const result = spawnSync('git', ['show', `${sha}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' });
  return result.status === 0 ? result.stdout : undefined;
}

/**
 * Walks back through the commits that touched package.json while they still have the current version.
 * @param {string} plugin
 * @param {string} version
 */
function findReleaseCommit(plugin, version) {
  const path = `plugins/${plugin}/package.json`;
  /** @type {VersionCommit[]} */
  const history = [];
  for (const sha of git(['log', '--format=%H', 'HEAD', '--', path]).split('\n').filter(Boolean)) {
    const manifest = showFile(sha, path);
    const commitVersion = manifest === undefined ? undefined : String(JSON.parse(manifest).version);
    history.push({ sha, version: commitVersion });
    if (commitVersion !== version) break;
  }
  return releaseCommit(history, version);
}

/**
 * @param {string} tag
 * @returns {{ assets: string[] } | undefined}
 */
function findRelease(tag) {
  const result = spawnSync('gh', ['release', 'view', tag, '--json', 'assets'], { cwd: REPO_ROOT, encoding: 'utf8' });
  if (result.status === 0) return { assets: JSON.parse(result.stdout).assets.map((/** @type {{ name: string }} */ asset) => asset.name) };
  if (/release not found/i.test(result.stderr)) return undefined;
  throw new CliError(`gh release view ${tag} failed: ${result.stderr.trim() || result.error?.message}`);
}

/**
 * The same layout the release workflow always shipped: <plugin>/ at the root with the contents of src/ inside,
 * taken from the release commit rather than the checkout.
 * @param {string} plugin
 * @param {string} sha
 * @param {string} dir
 */
function packagePlugin(plugin, sha, dir) {
  const archive = join(dir, `${plugin}.zip`);
  git(['archive', '--format=zip', `--prefix=${plugin}/`, `--output=${archive}`, `${sha}:plugins/${plugin}/src`]);
  return archive;
}

/** @param {string[]} argv */
function main(argv) {
  const { values } = parseArgs({ args: argv, strict: true, options: { 'dry-run': { type: 'boolean' } } });
  const dryRun = values['dry-run'] ?? false;
  const temp = mkdtempSync(join(tmpdir(), 'publish-releases-'));
  try {
    for (const { plugin, version } of localPlugins(REPO_ROOT).values()) {
      const tag = `${plugin}@${version}`;
      if (!parseTag(tag)) {
        console.log(`${plugin}: version "${version}" is not a release version, skipped.`);
        continue;
      }
      const sha = findReleaseCommit(plugin, version);
      const changelog = sha === undefined ? undefined : showFile(sha, `plugins/${plugin}/CHANGELOG.md`);
      const notes = changelog === undefined ? undefined : extractChangelogSection(changelog, version);
      const action = publishAction({ plugin, notes, release: notes === undefined ? undefined : findRelease(tag) });

      if (action === 'unreleased' || action === 'done') {
        console.log(
          action === 'done' ? `${tag}: already released.` : `${tag}: no CHANGELOG.md section, not released with \`pnpm release\`, skipped.`
        );
        continue;
      }
      console.log(
        `${tag}: ${action === 'create' ? `tagging ${sha} and publishing the release` : `uploading ${plugin}.zip to the existing release`}.`
      );
      if (dryRun || sha === undefined) continue;

      const archive = packagePlugin(plugin, sha, temp);
      if (action === 'upload') {
        execFileSync('gh', ['release', 'upload', tag, archive, '--clobber'], { cwd: REPO_ROOT, stdio: 'inherit' });
        continue;
      }
      const notesFile = join(temp, `${plugin}.md`);
      writeFileSync(notesFile, notes || `Release of ${tag}.`);
      // Plugins release on their own, so none of them is "the latest" release of the repository
      execFileSync('gh', ['release', 'create', tag, archive, '--target', sha, '--title', tag, '--notes-file', notesFile, '--latest=false'], {
        cwd: REPO_ROOT,
        stdio: 'inherit'
      });
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof CliError ? error.message : error);
  process.exitCode = 1;
}
