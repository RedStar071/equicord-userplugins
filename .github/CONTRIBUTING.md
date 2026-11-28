# Contributing to Equicord Userplugins

Thank you for your interest in contributing! This document explains how to set
up the repository, make a change, and submit it.

> [!IMPORTANT]
>
> Please be respectful and constructive in all interactions.
> [Read our Code of Conduct](./CODE_OF_CONDUCT.md).

## Goals

This repository is a pnpm monorepo of third party
[Equicord](https://github.com/Equicord/Equicord) userplugins. Each folder in
`plugins/` is one plugin, versioned and released on its own.

### Core values

- Plugins that are generally useful for the majority of users
- Type safety and code quality, checked against a real Equicord build
- Safety for the user's Discord account, since plugins such as AgentBridge act
  on it

### Target audience

Equicord users who build Equicord from source and add userplugins to
`src/userplugins`.

## Table of Contents

- [Getting started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Setup](#setup)
- [Development workflow](#development-workflow)
  - [Available commands](#available-commands)
  - [GitHub Actions security analysis](#github-actions-security-analysis)
  - [Project structure](#project-structure)
- [Code style](#code-style)
  - [Plugin rules](#plugin-rules)
  - [Naming conventions](#naming-conventions)
  - [Plugin guidelines](#plugin-guidelines)
- [Testing](#testing)
  - [Unit tests](#unit-tests)
  - [Equicord typecheck and build](#equicord-typecheck-and-build)
- [Submitting changes](#submitting-changes)
  - [Before submitting](#before-submitting)
  - [Pull request process](#pull-request-process)
  - [Commit messages and PR titles](#commit-messages-and-pr-titles)
  - [PR descriptions](#pr-descriptions)
  - [Releases](#releases)
- [Pre-commit hooks](#pre-commit-hooks)
- [AI-assisted contributions](#ai-assisted-contributions)
- [Questions](#questions)
- [License](#license)

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) 22 or newer (CI runs 22 and 24)
- [pnpm](https://pnpm.io/) 12 or newer (required, not npm or yarn). The
  repository pins `pnpm@12.18.0`, the same as Equicord. `mise.toml` installs
  both if you use [mise](https://mise.jdx.dev/).
- [Git](https://git-scm.com/), to clone Equicord for `pnpm equicord:check`

### Setup

1. Fork and clone the repository:

   ```sh
   git clone https://github.com/<your-username>/equicord-userplugins.git
   cd equicord-userplugins
   ```

2. Install dependencies. This also installs the Git hooks:

   ```sh
   pnpm install --frozen-lockfile
   ```

3. Set up an Equicord checkout for the real typecheck and build. This clones
   Equicord into `.equicord/`. Set `EQUICORD_DIR` to use your own clone instead:

   ```sh
   pnpm equicord:setup
   ```

## Development workflow

### Available commands

| Task                                | Command                                |
| ----------------------------------- | -------------------------------------- |
| Install dependencies                | `pnpm install --frozen-lockfile`       |
| Lint                                | `pnpm run lint`                        |
| Fix lint and formatting             | `pnpm run lint:fix`                    |
| Unit tests for every plugin         | `pnpm test`                            |
| Unit tests for one plugin           | `pnpm test --project <folder>`         |
| Update test snapshots               | `pnpm run test:update`                 |
| Standalone typecheck                | `pnpm run typecheck`                   |
| Clone Equicord into `.equicord/`    | `pnpm equicord:setup`                  |
| Copy plugins into Equicord          | `pnpm equicord:sync [folder...]`       |
| Typecheck and build inside Equicord | `pnpm equicord:check [folder...]`      |
| Create a plugin                     | `pnpm new-plugin <name> [description]` |
| Open a release pull request         | `pnpm release [plugin...]`             |

### GitHub Actions security analysis

CI runs [zizmor](https://docs.zizmor.sh/) against the GitHub Actions workflows
on every pull request. If you change a workflow in `.github/workflows/`, you can
run it locally after
[installing `zizmor`](https://docs.zizmor.sh/installation/):

```sh
zizmor .github/workflows
```

### Project structure

```text
plugins/<folder>/     one plugin per folder, named like its Equicord userplugins folder
├── src/              copied as is into Equicord/src/userplugins/<folder>
│   ├── index.ts(x)   holds definePlugin
│   └── native.ts     optional, runs in Electron's main process
├── tests/            Vitest tests, Equicord aliases mocked in tests/mocks
├── package.json      version, scripts and plugin only dependencies
├── vitest.config.ts  aliases the Equicord modules the plugin imports to tests/mocks
└── CHANGELOG.md      written by `pnpm release`
templates/plugin/     what `pnpm new-plugin` copies
scripts/              Equicord linking, scaffolding, typecheck and release scripts (.mjs)
```

Shared dev tools live in the root `package.json`: oxlint, oxfmt, TypeScript,
Vitest, husky, nano-staged, commitlint and cliff-jumper.

## Code style

When committing changes, keep an eye out for unintended formatting updates. They
make a pull request look noisier than it is and slow down review.

The repository uses [oxlint](https://oxc.rs/docs/guide/usage/linter.html) and
[oxfmt](https://oxc.rs/) with its own `.oxlintrc.json` and `.oxfmtrc.json`: 2
spaces, single quotes, and LF line endings. Equicord's own style rules (4
spaces, double quotes) don't apply here, and Equicord doesn't lint
`src/userplugins`. The pre-commit hook formats staged files. To get ahead of
issues, run `pnpm run lint:fix` before committing, and install oxlint in your
editor so CI doesn't fail.

> [!NOTE]
>
> On Windows with `core.autocrlf=true`, files can be checked out with CRLF line
> endings and `pnpm run lint` then fails on every file. Make sure the files you
> change use LF.

### Plugin rules

- **The folder name is the plugin identity.** It is the Equicord userplugins
  folder, the Vitest project name, the cliff-jumper `name`, and the release tag
  prefix, as in `agentBridge@0.1.0`.
- **`definePlugin({ name: '...' })` must be the first property, as a string
  literal**, and unique across Equicord. Equicord's build parses it.
- Plugin only dependencies go in the plugin's `package.json`. Shared dev tools
  stay in the root `package.json`.
- Each plugin's `vitest.config.ts` aliases the Equicord modules it imports to
  `tests/mocks`.

### Naming conventions

| Type                  | Convention                     | Example                              |
| --------------------- | ------------------------------ | ------------------------------------ |
| Plugin folder         | camelCase                      | `agentBridge`                        |
| Plugin name           | PascalCase of the folder       | `AgentBridge`                        |
| Package name          | `@equicord-userplugins/` kebab | `@equicord-userplugins/agent-bridge` |
| Release tag           | `<folder>@<version>`           | `agentBridge@0.1.0`                  |
| Scripts in `scripts/` | `.mjs` files                   | `new-plugin.mjs`                     |

`pnpm new-plugin <name>` takes the camelCase name and fills in the rest.

### Plugin guidelines

These guidelines are considered when reviewing pull requests. _This is by no
means an exhaustive list._

- Everything should be generally useful for the majority of users. Don't let
  that stop you if you've got a good concept, as your idea still might be a
  great addition.
- Everything should follow the oxlint rules as closely as possible, and should
  pass linting even if you must disable a rule for a single line.
- Scripts that run outside of a plugin go in the [scripts] directory, as `.mjs`
  files.
- Plugin specific rules live in the plugin's own README and in
  [AGENTS.md](../AGENTS.md). For example, AgentBridge must keep the plugin name
  `AgentBridge`, and its MCP changes must keep both protocol eras working.

## Testing

### Unit tests

Write unit tests with Vitest in the plugin's `tests/` folder, as `*.test.ts`:

```ts
import { describe, expect, it } from 'vitest';

describe('featureName', () => {
  it('handles the expected case', () => {
    expect(result).toBe(expected);
  });
});
```

Run every plugin with `pnpm test`, or one with `pnpm test --project <folder>`.
CI runs them with coverage on Node.js 22 and 24.

### Equicord typecheck and build

Plugins import Equicord aliases such as `@webpack/common` and `@utils/types`,
which don't resolve outside Equicord. **Only `pnpm equicord:check` fully
typechecks plugin code:** it copies the plugins into an Equicord checkout, then
typechecks and builds them there. `pnpm run typecheck` covers only the root and
plugin files without those imports.

```sh
pnpm equicord:check             # every plugin
pnpm equicord:check agentBridge # one plugin
```

CI runs it on every push and every Monday, to catch Equicord API changes early.

## Submitting changes

### Before submitting

1. Make sure your code follows the [code style](#code-style)
2. Run linting: `pnpm run lint` (or `pnpm run lint:fix`)
3. Run the standalone typecheck: `pnpm run typecheck`
4. Run tests: `pnpm test`
5. Typecheck and build inside Equicord: `pnpm equicord:check [folder...]`
6. Write or update tests for your changes

### Pull request process

1. Fork the repository and create a branch from `main`
2. Make your changes with clear, descriptive commits
3. Push your branch and open a pull request
   [here](https://github.com/RedStar071/equicord-userplugins/pulls), then fill
   in the [pull request template](#pr-descriptions)
4. Make sure CI passes: lint, unit tests, Equicord typecheck and build, and
   zizmor. autofix.ci may push lint fixes and snapshot updates to your branch.
5. Wait for review from the maintainer

### Commit messages and PR titles

We use [Conventional Commits](https://www.conventionalcommits.org/), checked by
commitlint with `@commitlint/config-conventional`. Pull requests are squash
merged with the PR title as the commit message in `main`, so the title must
follow the format too.

Format: `type(scope): description`

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`,
`ci`, `chore`, `revert`

Scope commits by plugin folder. cliff-jumper only counts commits that touch the
plugin, and the scope keeps its changelog readable.

Examples:

- `feat(agentBridge): add a tool to read pinned messages`
- `fix(agentBridge): keep the approval dialog on top`
- `ci: run zizmor on every pull request`
- `docs: update installation instructions`

> [!NOTE]
>
> Use lowercase letters in your pull request title.

### PR descriptions

A new pull request starts from the
[pull request template](./PULL_REQUEST_TEMPLATE.md). Keep its headings, tick the
type of change, and write your text under each heading. Its HTML comments,
including the checklist at the end, don't show in the rendered description.

If your pull request directly addresses an open issue, use the following under
**Linked issue**:

```text
Closes #123
```

This links the pull request to the issue and closes it when the pull request is
merged.

If you used AI tools, end the description with the disclosure line from the
[AI policy](../AI_POLICY.md#disclosure).

### Releases

The maintainer releases each plugin on its own. `pnpm release [plugin...]` runs
[cliff-jumper](https://github.com/favware/cliff-jumper) to bump the version and
write the plugin's `CHANGELOG.md`, then opens a pull request like
`chore(release): agentBridge@0.2.0`. When it merges, the release workflow tags
`agentBridge@0.2.0` and publishes its GitHub release with `agentBridge.zip`,
ready to extract into `userplugins`. `pnpm release --dry-run` shows what would
be released.

You don't need to bump versions in a pull request.

## Pre-commit hooks

Git hooks are managed with [husky](https://typicode.github.io/husky/) in
`.husky/` and installed by `pnpm install`, except in CI:

- `pre-commit` runs nano-staged, which formats staged files with oxfmt and runs
  `oxlint --fix` on staged scripts.
- `commit-msg` runs commitlint against the Conventional Commits format.

Don't skip the hooks with `--no-verify`. If a hook fails, fix the cause.

## AI-assisted contributions

AI tools are welcome. You may use them to write code, tests, documentation,
issues, and pull request descriptions, as long as you disclose it and take
responsibility for the change. A human must review every change before it is
submitted.

[Disclosure](../AI_POLICY.md#disclosure) gives the line to end the pull request
body with. The full rules are in [`AI_POLICY.md`](../AI_POLICY.md).

## Questions

**The issue tracker is only for bug reports and proposals.** If you have a
question, you can find us in our [Discord server].

## License

By contributing to Equicord Userplugins, you agree that your contributions will
be licensed under the [GPL-3.0-or-later](../LICENSE.md) license.

<!-- Link Dump -->

[discord server]: https://join.redstar071.dev
[scripts]: ../scripts
