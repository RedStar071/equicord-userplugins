import { compareVersions, fetchReleases, latestReleases, parseTag, type GitHubRelease } from '../src/releases.mjs';

const release = (tag: string, extra: Partial<GitHubRelease> = {}): GitHubRelease => {
  const plugin = tag.split('@')[0];
  return { tag_name: tag, assets: [{ name: `${plugin}.zip`, browser_download_url: `https://example.test/${tag}/${plugin}.zip` }], ...extra };
};

describe('parseTag', () => {
  test.each([
    ['agentBridge@0.1.0', { plugin: 'agentBridge', version: '0.1.0', stable: true }],
    ['agentBridge@1.0.0-beta.2', { plugin: 'agentBridge', version: '1.0.0-beta.2', stable: false }],
    ['v1.0.0', undefined],
    ['AgentBridge@0.1.0', undefined],
    ['agentBridge@latest', undefined],
    ['../x@1.0.0', undefined]
  ])('%s', (tag, expected) => {
    expect(parseTag(tag)).toEqual(expected);
  });
});

describe('compareVersions', () => {
  test.each([
    ['0.10.0', '0.9.0', 1],
    ['1.0.0', '1.0.0', 0],
    ['1.2.3', '1.3.0', -1]
  ])('%s vs %s', (a, b, expected) => {
    expect(compareVersions(a, b)).toBe(expected);
  });
});

describe('latestReleases', () => {
  test('keeps the highest stable version of each plugin that has its zip', () => {
    const latest = latestReleases([
      release('zeta@1.0.0'),
      release('agentBridge@0.9.0'),
      release('agentBridge@0.10.0'),
      release('agentBridge@0.11.0', { prerelease: true }),
      release('agentBridge@0.12.0', { draft: true }),
      release('agentBridge@1.0.0-rc.1'),
      release('agentBridge@2.0.0', { assets: [] }),
      release('not-a-plugin-tag')
    ]);

    expect([...latest.values()]).toEqual([
      { plugin: 'agentBridge', version: '0.10.0', tag: 'agentBridge@0.10.0', assetUrl: 'https://example.test/agentBridge@0.10.0/agentBridge.zip' },
      { plugin: 'zeta', version: '1.0.0', tag: 'zeta@1.0.0', assetUrl: 'https://example.test/zeta@1.0.0/zeta.zip' }
    ]);
  });
});

describe('fetchReleases', () => {
  test('follows pagination and sends GITHUB_TOKEN', async () => {
    const pages: Record<string, Response> = {
      'https://api.github.com/repos/o/r/releases?per_page=100': Response.json([release('a@1.0.0')], {
        headers: { link: '<https://api.github.com/repositories/1/releases?per_page=100&page=2>; rel="next", <x>; rel="last"' }
      }),
      'https://api.github.com/repositories/1/releases?per_page=100&page=2': Response.json([release('b@1.0.0')])
    };
    const fetch = vi.fn(async (url: string, _init?: RequestInit) => pages[url]);

    const releases = await fetchReleases({ fetch, token: 'secret', repository: 'o/r' });

    expect(releases.map((r) => r.tag_name)).toEqual(['a@1.0.0', 'b@1.0.0']);
    expect(fetch.mock.calls[0][1]).toMatchObject({ headers: { authorization: 'Bearer secret' } });
  });

  test('explains a used up rate limit', async () => {
    const fetch = async () => new Response('{}', { status: 403, statusText: 'Forbidden', headers: { 'x-ratelimit-remaining': '0' } });

    await expect(fetchReleases({ fetch, repository: 'o/r' })).rejects.toThrow('rate limit is used up, set GITHUB_TOKEN');
  });

  test('reports a network failure', async () => {
    const fetch = async () => {
      throw new TypeError('fetch failed');
    };

    await expect(fetchReleases({ fetch, repository: 'o/r' })).rejects.toThrow('Could not fetch releases of o/r: fetch failed.');
  });
});
