import {
  countUnreleasedCommits,
  extractChangelogSection,
  parseBumpedVersion,
  parseReleaseArgs,
  planRelease,
  publishAction,
  releaseBody,
  releaseBranchName,
  releaseCommit,
  releaseTitle,
  setMarkedVersion,
  versionFiles
} from '../lib/release.mjs';

const CHANGELOG = `# Changelog

All notable changes to this project will be documented in this file.

# [agentBridge@0.3.0](https://github.com/o/r/compare/agentBridge@0.2.0...agentBridge@0.3.0) - (2026-12-01)

## 🐛 Bug Fixes

- **agentBridge:** Keep the approval dialog on top ([abc1234](https://github.com/o/r/commit/abc1234))

# [agentBridge@0.2.0](https://github.com/o/r/tree/agentBridge@0.2.0) - (2026-11-28)

## 🚀 Features

- **agentBridge:** Add AgentBridge plugin ([3f3db4e](https://github.com/o/r/commit/3f3db4e))
`;

describe('parseReleaseArgs', () => {
  test('reads names and flags', () => {
    expect(parseReleaseArgs(['agentBridge', '--dry-run', 'agentBridge'])).toEqual({
      plugins: ['agentBridge'],
      dryRun: true,
      push: true,
      help: false
    });
    expect(parseReleaseArgs(['--no-push'])).toEqual({ plugins: [], dryRun: false, push: false, help: false });
  });

  test.each(['../agentBridge', 'AgentBridge', 'agent-bridge', '--yes'])('rejects %s', (arg) => {
    expect(() => parseReleaseArgs([arg])).toThrow();
  });
});

describe('planRelease', () => {
  const commits: Record<string, number> = { agentBridge: 2, messageLogger: 0 };
  const countCommits = (plugin: string) => commits[plugin] ?? 0;
  const available = ['agentBridge', 'messageLogger'];

  test('without names, picks the plugins with releasable commits', () => {
    expect(planRelease({ requested: [], available, countCommits })).toEqual({ release: ['agentBridge'], skipped: ['messageLogger'] });
  });

  test('releases a named plugin', () => {
    expect(planRelease({ requested: ['agentBridge'], available, countCommits })).toEqual({ release: ['agentBridge'], skipped: [] });
  });

  test('refuses a named plugin with nothing to release', () => {
    expect(() => planRelease({ requested: ['agentBridge', 'messageLogger'], available, countCommits })).toThrow(
      /Nothing to release for messageLogger/
    );
  });

  test('refuses a name that is not in plugins/', () => {
    expect(() => planRelease({ requested: ['cli'], available, countCommits })).toThrow(/Unknown plugin cli/);
  });
});

describe('countUnreleasedCommits', () => {
  test('counts the commits of unreleased sections only', () => {
    const context = JSON.stringify([
      { version: null, commits: [{ id: 'a' }, { id: 'b' }] },
      { version: 'agentBridge@0.1.0', commits: [{ id: 'c' }] }
    ]);
    expect(countUnreleasedCommits(context)).toBe(2);
  });

  test('is zero when every commit was skipped', () => {
    expect(countUnreleasedCommits(JSON.stringify([{ version: null, commits: [] }]))).toBe(0);
  });
});

describe('parseBumpedVersion', () => {
  test('reads the version from cliff-jumper output, with or without colours', () => {
    const output = '\u001b[36mℹ️ Bumping the minor version of agentBridge\u001b[39m\n\u001b[32m📦 Bumped agentBridge@0.2.0\u001b[39m\n';
    expect(parseBumpedVersion(output)).toBe('0.2.0');
    expect(parseBumpedVersion('📦 Bumped @scope/pkg@1.0.0-beta.1')).toBe('1.0.0-beta.1');
  });

  test('is undefined when nothing was bumped', () => {
    expect(parseBumpedVersion('No recommended bump level found for agentBridge')).toBeUndefined();
  });
});

describe('versionFiles', () => {
  test('lists the declared files, normalized', () => {
    expect(versionFiles({ release: { versionFiles: ['src/native.ts', './src\\index.ts'] } })).toEqual(['src/native.ts', 'src/index.ts']);
    expect(versionFiles({ version: '0.1.0' })).toEqual([]);
  });

  test.each([['../package.json'], ['src/../../x.ts'], ['/etc/passwd'], ['C:\\x.ts']])('rejects %s, outside the plugin folder', (file) => {
    expect(() => versionFiles({ release: { versionFiles: [file] } })).toThrow(/inside the plugin folder/);
  });

  test('rejects a value that is not a list of paths', () => {
    expect(() => versionFiles({ release: { versionFiles: 'src/native.ts' } })).toThrow(/list of paths/);
  });
});

describe('setMarkedVersion', () => {
  test('replaces the version on marked lines only', () => {
    const source = "const A = '0.1.0';\nconst INFO = { version: '0.1.0' }; // x-release-version\r\n";
    expect(setMarkedVersion(source, '0.2.0', 'native.ts')).toBe("const A = '0.1.0';\nconst INFO = { version: '0.2.0' }; // x-release-version\r\n");
  });

  test('fails when the file has no marked line', () => {
    expect(() => setMarkedVersion("const INFO = { version: '0.1.0' };", '0.2.0', 'native.ts')).toThrow(/native.ts .* no line has/);
  });

  test('fails when a marked line has no version', () => {
    expect(() => setMarkedVersion('// x-release-version\n', '0.2.0', 'native.ts')).toThrow(/native.ts:1/);
  });
});

describe('extractChangelogSection', () => {
  test('returns the section of a version without its heading', () => {
    expect(extractChangelogSection(CHANGELOG, '0.2.0')).toBe(
      '## 🚀 Features\n\n- **agentBridge:** Add AgentBridge plugin ([3f3db4e](https://github.com/o/r/commit/3f3db4e))'
    );
  });

  test('stops at the next version', () => {
    expect(extractChangelogSection(CHANGELOG, '0.3.0')).toBe(
      '## 🐛 Bug Fixes\n\n- **agentBridge:** Keep the approval dialog on top ([abc1234](https://github.com/o/r/commit/abc1234))'
    );
  });

  test('reads headings without the plugin prefix', () => {
    expect(extractChangelogSection('# [1.0.0] - (2026-01-01)\n\n- Change\n', '1.0.0')).toBe('- Change');
  });

  test.each(['0.1.0', '0.2', '0x2x0'])('is undefined for %s, which has no section', (version) => {
    expect(extractChangelogSection(CHANGELOG, version)).toBeUndefined();
  });
});

describe('release pull request', () => {
  const one = [{ plugin: 'agentBridge', version: '0.2.0' }];
  const two = [...one, { plugin: 'messageLogger', version: '1.0.0' }];

  test('names the branch after the tag, or the date for several plugins', () => {
    const date = new Date('2026-11-28T12:00:00Z');
    expect(releaseBranchName(one, date)).toBe('release/agentBridge@0.2.0');
    expect(releaseBranchName(two, date)).toBe('release/2026-11-28');
  });

  test('titles it with every tag', () => {
    expect(releaseTitle(two)).toBe('chore(release): agentBridge@0.2.0, messageLogger@1.0.0');
  });

  test('lists each changelog section under its tag, one heading level down', () => {
    const body = releaseBody([
      { plugin: 'agentBridge', version: '0.2.0', section: '## 🚀 Features\n\n- Add a tool' },
      { plugin: 'messageLogger', version: '1.0.0', section: '' }
    ]);
    expect(body).toContain('## agentBridge@0.2.0\n\n### 🚀 Features\n\n- Add a tool');
    expect(body).toContain('## messageLogger@1.0.0\n\n_No changelog entries._');
  });
});

describe('releaseCommit', () => {
  test('is the commit that set the current version, past later package.json edits', () => {
    const history = [
      { sha: 'deps', version: '0.2.0' },
      { sha: 'release', version: '0.2.0' },
      { sha: 'older', version: '0.1.0' },
      { sha: 'oldest', version: '0.2.0' }
    ];
    expect(releaseCommit(history, '0.2.0')).toBe('release');
  });

  test('is undefined when HEAD has another version', () => {
    expect(releaseCommit([{ sha: 'a', version: '0.1.0' }], '0.2.0')).toBeUndefined();
  });
});

describe('publishAction', () => {
  test.each([
    ['no changelog section', undefined, undefined, 'unreleased'],
    ['no release yet', '- Change', undefined, 'create'],
    ['a release without the zip', '- Change', { assets: ['other.zip'] }, 'upload'],
    ['a release with the zip', '- Change', { assets: ['agentBridge.zip'] }, 'done']
  ] as const)('%s', (_, notes, release, expected) => {
    expect(publishAction({ plugin: 'agentBridge', notes, release: release && { assets: [...release.assets] } })).toBe(expected);
  });
});
