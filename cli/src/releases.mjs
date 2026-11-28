// Finds the latest release of each plugin. Tags look like agentBridge@0.1.0 and carry an agentBridge.zip asset.
import { CliError } from './errors.mjs';

export const REPOSITORY = 'RedStar071/equicord-userplugins';
const USER_AGENT = 'equicord-userplugins-cli';
const MAX_PAGES = 10;

/**
 * @typedef {{ name: string, browser_download_url: string }} GitHubAsset
 * @typedef {{ tag_name: string, draft?: boolean, prerelease?: boolean, assets?: GitHubAsset[] }} GitHubRelease
 * @typedef {{ plugin: string, version: string, tag: string, assetUrl: string }} PluginRelease
 * @typedef {(input: string, init?: RequestInit) => Promise<Response>} Fetch
 */

/**
 * Plugin folder names, as the release workflow and `pnpm new-plugin` accept them. Anything else could escape userplugins.
 * @param {string} name
 */
export const isPluginName = (name) => /^[a-z][a-zA-Z0-9]*$/.test(name);

/**
 * @param {string} tag
 * @returns {{ plugin: string, version: string, stable: boolean } | undefined}
 */
export function parseTag(tag) {
  const match = /^([a-z][a-zA-Z0-9]*)@(\d+\.\d+\.\d+)(-[0-9A-Za-z.-]+)?$/.exec(tag);
  if (!match) return undefined;
  return { plugin: match[1], version: `${match[2]}${match[3] ?? ''}`, stable: match[3] === undefined };
}

/**
 * Compares two `major.minor.patch` versions numerically.
 * @param {string} a
 * @param {string} b
 */
export function compareVersions(a, b) {
  const left = a.split(/[.-]/, 3).map(Number);
  const right = b.split(/[.-]/, 3).map(Number);
  for (let index = 0; index < 3; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/**
 * Picks the highest stable version of each plugin that already has its zip attached.
 * @param {GitHubRelease[]} releases
 * @returns {Map<string, PluginRelease>} sorted by plugin name
 */
export function latestReleases(releases) {
  /** @type {Map<string, PluginRelease>} */
  const latest = new Map();
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const tag = parseTag(release.tag_name);
    if (!tag?.stable) continue;
    const asset = release.assets?.find((candidate) => candidate.name === `${tag.plugin}.zip`);
    if (!asset) continue;
    const current = latest.get(tag.plugin);
    if (current && compareVersions(current.version, tag.version) >= 0) continue;
    latest.set(tag.plugin, { plugin: tag.plugin, version: tag.version, tag: release.tag_name, assetUrl: asset.browser_download_url });
  }
  return new Map([...latest].sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * @param {Response} response
 * @param {string} what
 */
function responseError(response, what) {
  const limited = (response.status === 403 || response.status === 429) && response.headers.get('x-ratelimit-remaining') === '0';
  const hint = limited ? ' The GitHub API rate limit is used up, set GITHUB_TOKEN to raise it.' : '';
  return new CliError(`Could not fetch ${what}: HTTP ${response.status} ${response.statusText}.${hint}`.trim());
}

/**
 * @param {Fetch} fetch
 * @param {string} url
 * @param {RequestInit} init
 * @param {string} what
 */
async function request(fetch, url, init, what) {
  try {
    return await fetch(url, init);
  } catch (error) {
    throw new CliError(`Could not fetch ${what}: ${error instanceof Error ? error.message : String(error)}.`, { cause: error });
  }
}

/**
 * Lists every release of the repository through the GitHub REST API, following pagination.
 * @param {{ fetch: Fetch, token?: string, repository?: string }} options
 * @returns {Promise<GitHubRelease[]>}
 */
export async function fetchReleases({ fetch, token, repository = REPOSITORY }) {
  /** @type {Record<string, string>} */
  const headers = { accept: 'application/vnd.github+json', 'user-agent': USER_AGENT, 'x-github-api-version': '2022-11-28' };
  if (token) headers.authorization = `Bearer ${token}`;

  /** @type {GitHubRelease[]} */
  const releases = [];
  /** @type {string | undefined} */
  let url = `https://api.github.com/repos/${repository}/releases?per_page=100`;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const response = await request(fetch, url, { headers }, `releases of ${repository}`);
    if (!response.ok) throw responseError(response, `releases of ${repository}`);
    releases.push(.../** @type {GitHubRelease[]} */ (await response.json()));
    url = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
  }
  return releases;
}

/**
 * Downloads a release asset. The token isn't sent: assets of a public repository don't need it.
 * @param {{ fetch: Fetch, release: PluginRelease }} options
 * @returns {Promise<Uint8Array>}
 */
export async function downloadRelease({ fetch, release }) {
  const what = `${release.plugin}.zip from ${release.tag}`;
  const response = await request(fetch, release.assetUrl, { headers: { 'user-agent': USER_AGENT } }, what);
  if (!response.ok) throw responseError(response, what);
  return new Uint8Array(await response.arrayBuffer());
}
