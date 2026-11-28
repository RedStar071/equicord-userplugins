import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { main, type Io } from '../src/cli.mjs';
import { createZip, fakeEquicord, tempDir, writeFiles, type ZipEntry } from './fixtures';

const API = 'https://api.github.com/repos/RedStar071/equicord-userplugins/releases?per_page=100';

/** Serves one release per entry of `zips`, keyed by tag, from a mocked GitHub. */
function harness({ zips = {}, root = tempDir(), prompt }: { zips?: Record<string, ZipEntry[]>; root?: string; prompt?: Io['prompt'] } = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const assets = new Map(Object.entries(zips).map(([tag, entries]) => [`https://example.test/${tag}.zip`, createZip(entries)]));
  const releases = Object.keys(zips).map((tag) => ({
    tag_name: tag,
    assets: [{ name: `${tag.split('@')[0]}.zip`, browser_download_url: `https://example.test/${tag}.zip` }]
  }));
  const fetch = vi.fn(async (url: string) => {
    if (url === API) return Response.json(releases);
    const asset = assets.get(url);
    return asset ? new Response(asset) : new Response('Not Found', { status: 404, statusText: 'Not Found' });
  });
  const run = vi.fn<Io['run']>();
  const io: Io = { env: {}, cwd: process.cwd(), fetch, run, stdout: (line) => out.push(line), stderr: (line) => err.push(line), prompt, root };
  return { io, out, err, run };
}

const demoZip = (version: string): ZipEntry[] => [{ path: 'demo/' }, { path: 'demo/index.ts', content: `export const version = '${version}';\n` }];
const pluginPath = (equicord: string, path: string) => join(equicord, 'src', 'userplugins', path);
const pluginFile = (equicord: string, path: string) => readFileSync(pluginPath(equicord, path), 'utf8');
const record = (equicord: string, plugin: string) => JSON.parse(pluginFile(equicord, `${plugin}/.equicord-userplugins.json`));

describe('install', () => {
  test('installs the latest release of every plugin', async () => {
    const equicord = fakeEquicord();
    const { io, out } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0'), 'demo@0.2.0': demoZip('0.2.0') } });

    expect(await main(['install', '--equicord-dir', equicord], io)).toBe(0);

    expect(pluginFile(equicord, 'demo/index.ts')).toBe("export const version = '0.2.0';\n");
    expect(record(equicord, 'demo')).toEqual({ plugin: 'demo', version: '0.2.0', source: 'release' });
    expect(out.join('\n')).toContain('Rebuild Equicord to load the change');
  });

  test('replaces the old folder instead of merging into it', async () => {
    const equicord = fakeEquicord();
    writeFiles(equicord, { 'src/userplugins/demo/index.ts': 'old', 'src/userplugins/demo/stale.ts': 'old' });
    const { io } = harness({ zips: { 'demo@0.2.0': demoZip('0.2.0') } });

    await main(['install', 'demo', '--equicord-dir', equicord], io);

    expect(existsSync(pluginPath(equicord, 'demo/stale.ts'))).toBe(false);
  });

  test('copies plugins from the clone with --source local', async () => {
    const equicord = fakeEquicord();
    const root = tempDir();
    writeFiles(root, { 'plugins/demo/src/index.tsx': 'local', 'plugins/demo/package.json': '{"version":"1.2.3"}', 'plugins/notes.md': '' });
    const { io, out } = harness({ root });

    await main(['install', '--source', 'local', '--equicord-dir', equicord], io);

    expect(pluginFile(equicord, 'demo/index.tsx')).toBe('local');
    expect(out[0]).toBe(`Installed demo 1.2.3 (local) to ${pluginPath(equicord, 'demo')}`);
  });

  test('asks which plugins to install in a terminal', async () => {
    const equicord = fakeEquicord();
    const zips = { 'alpha@1.0.0': [{ path: 'alpha/index.ts', content: 'a' }], 'beta@1.0.0': [{ path: 'beta/index.ts', content: 'b' }] };
    const { io } = harness({ zips, prompt: async () => '2' });

    await main(['install', '--equicord-dir', equicord], io);

    expect(existsSync(pluginPath(equicord, 'alpha'))).toBe(false);
    expect(pluginFile(equicord, 'beta/index.ts')).toBe('b');
  });

  test('builds and injects after installing', async () => {
    const equicord = fakeEquicord();
    const { io, run } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } });

    await main(['install', '--inject', '--equicord-dir', equicord], io);

    expect(run.mock.calls).toEqual([
      ['pnpm', ['build'], equicord],
      ['pnpm', ['inject'], equicord]
    ]);
  });

  test('reports a failed build', async () => {
    const equicord = fakeEquicord();
    const { io, run, err } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } });
    run.mockImplementation(() => {
      throw new Error('Command failed: pnpm build');
    });

    expect(await main(['install', '--build', '--equicord-dir', equicord], io)).toBe(1);

    expect(err).toEqual(['`pnpm build` failed: Command failed: pnpm build.']);
  });

  test('clones Equicord and installs its dependencies with --setup', async () => {
    const equicord = join(tempDir(), 'Equicord');
    const { io, run } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } });
    run.mockImplementation((command) => {
      if (command === 'git') writeFiles(equicord, { 'src/Vencord.ts': '' });
    });

    expect(await main(['install', '--setup', '--equicord-dir', equicord], io)).toBe(0);

    expect(run.mock.calls.map(([command, args]) => [command, ...args])).toEqual([
      ['git', 'clone', '--depth', '1', 'https://github.com/Equicord/Equicord', equicord],
      ['pnpm', 'install', '--frozen-lockfile']
    ]);
    expect(pluginFile(equicord, 'demo/index.ts')).toContain('0.1.0');
  });

  test.each([['nope'], ['../../evil']])('rejects the unknown plugin %s', async (name) => {
    const { io, err } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } });

    expect(await main(['install', name, '--equicord-dir', fakeEquicord()], io)).toBe(1);

    expect(err).toEqual([`Unknown plugin: ${name}. Available: demo.`]);
  });

  test('refuses a release zip with files outside its plugin folder', async () => {
    const equicord = fakeEquicord();
    const { io, err } = harness({ zips: { 'demo@0.1.0': [...demoZip('0.1.0'), { path: 'other/index.ts', content: 'x' }] } });

    expect(await main(['install', '--equicord-dir', equicord], io)).toBe(1);

    expect(err).toEqual(['demo.zip has "other/index.ts" outside the demo/ folder.']);
    expect(existsSync(pluginPath(equicord, 'demo'))).toBe(false);
  });

  test('says when nothing has been released yet', async () => {
    const { io, err } = harness();

    expect(await main(['install', '--equicord-dir', fakeEquicord()], io)).toBe(1);

    expect(err).toEqual(['No plugin has a release yet. Try --source local from a clone.']);
  });

  test('needs a checkout unless --setup is passed', async () => {
    const missing = join(tempDir(), 'Equicord');
    const { io, err } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } });

    expect(await main(['install', '--equicord-dir', missing], io)).toBe(1);

    expect(err).toEqual([`No Equicord checkout at ${missing}. Pass --setup to clone it, or point --equicord-dir or EQUICORD_DIR at your clone.`]);
  });

  test('resolves a relative EQUICORD_DIR against the working directory', async () => {
    const equicord = fakeEquicord();
    const { io } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } });

    await main(['install'], { ...io, env: { EQUICORD_DIR: basename(equicord) }, cwd: dirname(equicord) });

    expect(record(equicord, 'demo').version).toBe('0.1.0');
  });
});

describe('update', () => {
  test('reinstalls only installed plugins that have a newer release', async () => {
    const equicord = fakeEquicord();
    const before = harness({ zips: { 'alpha@1.0.0': [{ path: 'alpha/index.ts' }], 'beta@1.0.0': [{ path: 'beta/index.ts' }] } });
    await main(['install', '--equicord-dir', equicord, '-y'], before.io);
    const { io, out } = harness({
      zips: {
        'alpha@1.1.0': [{ path: 'alpha/index.ts', content: 'new' }],
        'beta@1.0.0': [{ path: 'beta/index.ts' }],
        'gamma@1.0.0': [{ path: 'gamma/index.ts' }]
      }
    });

    await main(['update', '--equicord-dir', equicord], io);

    expect(pluginFile(equicord, 'alpha/index.ts')).toBe('new');
    expect(out).toContain('beta 1.0.0 is up to date.');
    expect(existsSync(pluginPath(equicord, 'gamma'))).toBe(false);
  });

  test('refuses a plugin that is not installed', async () => {
    const equicord = fakeEquicord();
    const { io, err } = harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } });

    expect(await main(['update', 'demo', '--equicord-dir', equicord], io)).toBe(1);

    expect(err).toEqual([`demo isn't installed in ${equicord}.`]);
  });
});

describe('remove', () => {
  test('deletes a plugin this CLI installed', async () => {
    const equicord = fakeEquicord();
    await main(['install', '--equicord-dir', equicord], harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } }).io);

    expect(await main(['remove', 'demo', '-y', '--equicord-dir', equicord], harness().io)).toBe(0);

    expect(existsSync(pluginPath(equicord, 'demo'))).toBe(false);
  });

  test('keeps the plugin when the confirmation is declined', async () => {
    const equicord = fakeEquicord();
    await main(['install', '--equicord-dir', equicord], harness({ zips: { 'demo@0.1.0': demoZip('0.1.0') } }).io);
    const { io, out } = harness({ prompt: async () => 'n' });

    await main(['remove', 'demo', '--equicord-dir', equicord], io);

    expect(out).toEqual(['Nothing removed.']);
    expect(existsSync(pluginPath(equicord, 'demo/index.ts'))).toBe(true);
  });

  test('leaves userplugins from elsewhere alone', async () => {
    const equicord = fakeEquicord();
    writeFiles(equicord, { 'src/userplugins/someoneElse/index.ts': '' });
    const { io, err } = harness();

    expect(await main(['remove', 'someoneElse', '-y', '--equicord-dir', equicord], io)).toBe(1);

    expect(err).toEqual(["someoneElse wasn't installed from this repository, remove it by hand."]);
    expect(existsSync(pluginPath(equicord, 'someoneElse/index.ts'))).toBe(true);
  });
});

describe('list', () => {
  test('shows each latest release next to what is installed', async () => {
    const equicord = fakeEquicord();
    await main(['install', '--equicord-dir', equicord], harness({ zips: { 'agentBridge@0.1.0': [{ path: 'agentBridge/index.tsx' }] } }).io);
    const { io, out } = harness({ zips: { 'agentBridge@0.2.0': [{ path: 'agentBridge/index.tsx' }], 'zeta@1.0.0': [{ path: 'zeta/index.ts' }] } });

    await main(['list', '--equicord-dir', equicord], io);

    expect(out).toEqual([
      ['Plugin       Latest release  Installed', 'agentBridge  0.2.0           0.1.0 (release)', 'zeta         1.0.0           -'].join('\n'),
      `\nEquicord checkout: ${equicord}`
    ]);
  });
});
