// Runs `tsc --noEmit` for the root, the CLI, the release scripts, and every plugin that has a tsconfig.json.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const projects = [
  root,
  resolve(root, 'cli'),
  resolve(root, 'scripts'),
  ...readdirSync(resolve(root, 'plugins'))
    .map((name) => resolve(root, 'plugins', name))
    .filter((dir) => existsSync(resolve(dir, 'tsconfig.json')))
];

let failed = false;
for (const project of projects) {
  console.log(`tsc ${relative(root, project) || '.'}`);
  const { status } = spawnSync(process.execPath, [tsc, '--noEmit', '-p', project], { stdio: 'inherit' });
  failed ||= status !== 0;
}
process.exit(failed ? 1 : 0);
