#!/usr/bin/env node
// Installs the userplugins of this repository into an Equicord source checkout. Run with --help for usage.
import { createInterface } from 'node:readline/promises';

import { main } from './src/cli.mjs';
import { runCommand } from './src/equicord.mjs';

const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);

/** @param {string} question */
async function prompt(question) {
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await readline.question(question);
  } finally {
    readline.close();
  }
}

process.exitCode = await main(process.argv.slice(2), {
  env: process.env,
  // `pnpm userplugins` runs from the repository root, INIT_CWD is where the user typed it
  cwd: process.env.INIT_CWD ?? process.cwd(),
  fetch: globalThis.fetch,
  run: runCommand,
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
  prompt: interactive ? prompt : undefined
});
