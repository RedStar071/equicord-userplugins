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

1. Download `<plugin>.zip` from the latest `<plugin>@*` release and extract it
   into `Equicord/src/userplugins/`, or sync from a clone of this repository:

   ```sh
   # macOS / Linux, every plugin or only the ones you name
   EQUICORD_DIR=~/Equicord pnpm equicord:sync
   EQUICORD_DIR=~/Equicord pnpm equicord:sync agentBridge
   ```

   ```powershell
   # Windows PowerShell
   $env:EQUICORD_DIR = "$HOME\Equicord"; pnpm equicord:sync
   ```

2. Rebuild Equicord with `pnpm build` and restart Discord.
3. Enable the plugin in Settings → Equicord → Plugins.

## Development

### Layout

```
plugins/<name>/     one plugin per folder, named like its Equicord userplugins folder
  src/              copied as is into Equicord/src/userplugins/<name>
  tests/            Vitest tests, Equicord aliases mocked in tests/mocks
  package.json      version, scripts and plugin only dependencies
  CHANGELOG.md      written by cliff-jumper on release
templates/plugin/   what `pnpm new-plugin` copies
scripts/            Equicord linking and scaffolding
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
| Standalone typecheck                | `pnpm run typecheck`                   |
| Clone Equicord into `.equicord/`    | `pnpm equicord:setup`                  |
| Copy plugins into Equicord          | `pnpm equicord:sync [plugin...]`       |
| Typecheck and build inside Equicord | `pnpm equicord:check [plugin...]`      |
| Create a plugin                     | `pnpm new-plugin <name> [description]` |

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

```sh
pnpm --filter @equicord-userplugins/agent-bridge bump
```

This bumps the version, updates the plugin `CHANGELOG.md`, and pushes a tag like
`agentBridge@0.2.0` with a GitHub release. The release workflow then attaches
`agentBridge.zip`, ready to extract into `userplugins`.

## Sponsor

These plugins are free, and I make them in my spare time. If they help you,
support helps me keep them working as Discord and Equicord change.

[![Sponsor on GitHub](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/RedStar071)
[![Buy me a coffee on Ko-fi](https://img.shields.io/badge/Buy%20me%20a%20coffee-Ko--fi-ff5e5b?logo=kofi&logoColor=white)](https://ko-fi.com/RedStar071)
[![Support on Patreon](https://img.shields.io/badge/Support-Patreon-f96854?logo=patreon&logoColor=white)](https://www.patreon.com/RedStar071)
[![Donate with PayPal](https://img.shields.io/badge/Donate-PayPal-00457c?logo=paypal&logoColor=white)](https://donate.redstar071.dev/paypal)

## License

[GPL-3.0-or-later](./LICENSE.md), like Equicord and Vencord.
