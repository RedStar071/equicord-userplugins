<p align="center">
  <h1 align="center">Equicord Userplugins</h1>
  <p align="center">
    <strong>A monorepo of Equicord userplugins by RedStar071</strong>
  </p>
  <p align="center">
    <a href="https://github.com/sponsors/RedStar071"><img src="https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=githubsponsors&logoColor=white" alt="Sponsor on GitHub"></a>
    <a href="https://ko-fi.com/RedStar071"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-Ko--fi-ff5e5b?logo=kofi&logoColor=white" alt="Buy me a coffee on Ko-fi"></a>
  </p>
</p>

**Table of Contents**

- [Equicord Userplugins](#equicord-userplugins)
  - [Plugins](#plugins)
  - [Installation](#installation)
  - [Development](#development)
    - [Layout](#layout)
    - [Commands](#commands)
    - [Creating a plugin](#creating-a-plugin)
    - [Releasing a plugin](#releasing-a-plugin)
  - [Sponsor](#sponsor)
  - [License](#license)

## Plugins

| Plugin                               | Description                                                                             |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| [AgentBridge](./plugins/agentBridge) | Lets AI agents use Discord as you through a local MCP server and WebMCP, with approvals |

## Installation

These are third party plugins, so they install like any custom plugin: you need
a source build of Equicord (see the
[Equicord README](https://github.com/Equicord/Equicord#installing--uninstalling))
and each plugin goes in `src/userplugins`.

> [!IMPORTANT]
>
> Equicord only loads a plugin when its folder sits directly in
> `src/userplugins` with `index.ts` or `index.tsx` inside. Don't clone this
> whole repository into `userplugins`:
> `userplugins/equicord-userplugins/plugins/agentBridge` is too deep and won't
> load. Copy single plugin folders instead, as below.

The `userplugins` CLI in this repository does the copying, rebuilding and
injecting for you. It needs Node.js 22 or later, Git and pnpm, and nothing else:
it has no dependencies, so you don't even need `pnpm install` here.

```sh
git clone https://github.com/RedStar071/equicord-userplugins
cd equicord-userplugins

# First time: clone Equicord into .equicord/, install every released plugin,
# build Equicord and patch Discord with it
pnpm userplugins install --setup --inject

# Already have an Equicord clone? Point at it and pick what to install
pnpm userplugins install agentBridge --equicord-dir ~/Equicord --build
```

Then restart Discord and enable the plugin in Settings → Equicord → Plugins.

| Task                                     | Command                                |
| ---------------------------------------- | -------------------------------------- |
| Show available and installed plugins     | `pnpm userplugins list`                |
| Install plugins (all, or a pick)         | `pnpm userplugins install [plugin...]` |
| Update installed plugins to new releases | `pnpm userplugins update [plugin...]`  |
| Remove plugins                           | `pnpm userplugins remove <plugin...>`  |
| Every option                             | `pnpm userplugins --help`              |

- `--equicord-dir <path>` picks the Equicord clone. Without it the CLI uses
  `EQUICORD_DIR`, else `.equicord/` in this repository.
- `--source release` (the default) downloads `<plugin>.zip` from the latest
  `<plugin>@*` release. `--source local` copies `plugins/<plugin>/src` from this
  clone instead, which is how you try unreleased changes.
- `--setup` clones Equicord and installs its dependencies when the checkout is
  missing. `--build` runs Equicord's `pnpm build` afterwards, and `--inject`
  also runs `pnpm inject`, Equicord's installer that patches your Discord
  client.
- `install` without names asks which plugins you want when it runs in a
  terminal, and installs all of them with `--yes` or in scripts.
- `remove` only deletes plugins that came from this repository and asks first
  unless you pass `--yes`.
- Set `GITHUB_TOKEN` if you hit the GitHub API rate limit.

To install by hand instead, download `<plugin>.zip` from the latest `<plugin>@*`
release, extract it into `Equicord/src/userplugins/`, then run `pnpm build` in
Equicord and restart Discord.

## Development

### Layout

```
plugins/<name>/     one plugin per folder, named like its Equicord userplugins folder
  src/              copied as is into Equicord/src/userplugins/<name>
  tests/            Vitest tests, Equicord aliases mocked in tests/mocks
  package.json      version, scripts and plugin only dependencies
  CHANGELOG.md      written by `pnpm release`
cli/                `pnpm userplugins`, the installer CLI (not a plugin)
templates/plugin/   what `pnpm new-plugin` copies
scripts/            Equicord linking, scaffolding and releasing
```

Shared tooling lives at the root: oxlint, oxfmt, TypeScript, Vitest, husky,
nano-staged and commitlint.

### Commands

| Task                                | Command                                |
| ----------------------------------- | -------------------------------------- |
| Install dependencies                | `pnpm install`                         |
| Lint                                | `pnpm run lint`                        |
| Fix lint and formatting             | `pnpm run lint:fix`                    |
| Unit tests for every plugin         | `pnpm test`                            |
| Unit tests for one plugin           | `pnpm test --project agentBridge`      |
| Unit tests for the installer CLI    | `pnpm test --project cli`              |
| Standalone typecheck                | `pnpm run typecheck`                   |
| Clone Equicord into `.equicord/`    | `pnpm equicord:setup`                  |
| Copy plugins into Equicord          | `pnpm equicord:sync [plugin...]`       |
| Typecheck and build inside Equicord | `pnpm equicord:check [plugin...]`      |
| Install plugins as a user would     | `pnpm userplugins <command>`           |
| Create a plugin                     | `pnpm new-plugin <name> [description]` |
| Open a release pull request         | `pnpm release [plugin...]`             |

Plugins import Equicord aliases such as `@webpack/common` and `@utils/types`, so
the real typecheck runs inside an Equicord checkout with `pnpm equicord:check`.
CI runs it on every push and every Monday, to catch Equicord API changes early.

### Creating a plugin

```sh
pnpm new-plugin messageLogger Logs deleted and edited messages.
pnpm install
pnpm test --project messageLogger
pnpm equicord:check messageLogger
```

The name must be camelCase. It becomes the folder name in `plugins/` and in
Equicord, and its PascalCase form becomes the plugin name in `definePlugin`.

### Releasing a plugin

Each plugin is versioned on its own with
[cliff-jumper](https://github.com/favware/cliff-jumper). Only commits that touch
the plugin folder count, so scope commits like `feat(agentBridge): ...`.

Releases go through a pull request, so the version bump lands on `main` like any
other change. Run it from an up-to-date `main` with a clean working tree:

```sh
pnpm release --dry-run    # show what would be released
pnpm release agentBridge  # or no names: every plugin with releasable commits
```

A commit is releasable when it touches the plugin folder and its type shows in
the changelog: `chore`, `ci` and `build` commits don't count.

For each plugin, this runs cliff-jumper to bump `package.json` and write
`CHANGELOG.md`, updates the plugin's other version files, and commits
`chore(<plugin>): release <version>` on a `release/` branch. Then it pushes the
branch and opens a pull request titled like `chore(release): agentBridge@0.2.0`.
It needs `gh auth login` or a `GITHUB_TOKEN`. `--no-push` stops before pushing.

When the pull request merges, the release workflow tags every plugin version
that has no release yet, like `agentBridge@0.2.0`, and publishes its GitHub
release with the changelog section as notes and `agentBridge.zip` attached,
ready to extract into `userplugins`. Rerunning the workflow is safe.

Files besides `package.json` that carry the version are listed in the plugin's
`package.json`, and the line to update ends with an `x-release-version` comment:

```json
{ "release": { "versionFiles": ["src/native.ts"] } }
```

```ts
const SERVER_INFO = { name: 'equicord-agent-bridge', version: '0.1.0' }; // x-release-version
```

## Sponsor

These plugins are free, and I make them in my spare time. If they help you,
support helps me keep them working as Discord and Equicord change.

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/RedStar071)
[![Buy me a coffee on Ko-fi](https://img.shields.io/badge/Buy%20me%20a%20coffee-Ko--fi-ff5e5b?logo=kofi&logoColor=white)](https://ko-fi.com/RedStar071)
[![Support on Patreon](https://img.shields.io/badge/Support-Patreon-f96854?logo=patreon&logoColor=white)](https://www.patreon.com/RedStar071)
[![Donate with PayPal](https://img.shields.io/badge/Donate-PayPal-00457c?logo=paypal&logoColor=white)](https://donate.redstar071.dev/paypal)

## License

[GPL-3.0-or-later](./LICENSE.md), like Equicord and Vencord.
