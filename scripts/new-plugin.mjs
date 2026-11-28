// Scaffolds a new plugin from templates/plugin.
// Usage: pnpm new-plugin <camelCaseName> [description...]
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const template = resolve(root, 'templates', 'plugin');
const [name, ...words] = process.argv.slice(2);

if (!name || !/^[a-z][a-zA-Z0-9]*$/.test(name)) {
  console.error(
    'Usage: pnpm new-plugin <camelCaseName> [description...]\nThe name becomes the folder in plugins/ and in Equicord userplugins, for example messageLogger.'
  );
  process.exit(1);
}

const target = resolve(root, 'plugins', name);
if (existsSync(target)) {
  console.error(`plugins/${name} already exists.`);
  process.exit(1);
}

const replacements = {
  __NAME__: name,
  __PASCAL__: name[0].toUpperCase() + name.slice(1),
  __KEBAB__: name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`),
  __DESCRIPTION__: words.join(' ') || 'Describe what this plugin does.'
};

// The description is free text, so escape it for the file it lands in
const escapers = {
  '.json': (value) => JSON.stringify(value).slice(1, -1),
  '.ts': (value) => value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
};

cpSync(template, target, { recursive: true });

function fill(dir) {
  for (const entry of readdirSync(dir)) {
    const path = resolve(dir, entry);
    if (statSync(path).isDirectory()) {
      fill(path);
      continue;
    }
    const escape = escapers[extname(path)] ?? ((value) => value);
    let content = readFileSync(path, 'utf8');
    for (const [key, value] of Object.entries(replacements)) content = content.replaceAll(key, escape(value));
    writeFileSync(path, content);
  }
}

fill(target);

// List the plugin in the issue templates and the root README
for (const file of ['bug_report.yml', 'feature_request.yml']) {
  const path = resolve(root, '.github', 'ISSUE_TEMPLATE', file);
  if (!existsSync(path)) continue;
  writeFileSync(
    path,
    readFileSync(path, 'utf8').replace('        - Repository tooling', `        - ${replacements.__PASCAL__}\n        - Repository tooling`)
  );
}
const readme = resolve(root, 'README.md');
const lines = readFileSync(readme, 'utf8').split('\n');
const lastRow = lines.findLastIndex((line) => line.startsWith('| [') && line.includes('](./plugins/'));
lines.splice(lastRow + 1, 0, `| [${replacements.__PASCAL__}](./plugins/${name}) | ${words.join(' ') || 'TODO'} |`);
writeFileSync(readme, lines.join('\n'));

console.log(`Created ${relative(root, target)}.

Next steps:
  pnpm install
  pnpm run lint:fix
  pnpm test --project ${name}
  pnpm equicord:check ${name}`);
