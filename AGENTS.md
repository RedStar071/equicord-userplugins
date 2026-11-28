# AGENTS.md

This repository is a **pnpm monorepo of Equicord userplugins**. Each folder in
`plugins/` is one plugin; its `src/` is copied as is into
`<Equicord>/src/userplugins/<folder>` and built by Equicord.

### Requirements

- **Node.js** >= 22
- **pnpm** >= 12 (repo pins `pnpm@12.18.0`, the same as Equicord)

### Common commands

| Task                         | Command                                            |
| ---------------------------- | -------------------------------------------------- |
| Install deps                 | `pnpm install --frozen-lockfile`                   |
| Lint                         | `pnpm run lint`                                    |
| Fix lint/format              | `pnpm run lint:fix`                                |
| Unit tests (all plugins)     | `pnpm test`                                        |
| Unit tests (one plugin)      | `pnpm test --project <folder>`                     |
| Standalone typecheck         | `pnpm run typecheck`                               |
| Equicord typecheck and build | `pnpm equicord:check [folder...]`                  |
| Installer CLI                | `pnpm userplugins <list\|install\|update\|remove>` |
| Installer CLI tests          | `pnpm test --project cli`                          |
| New plugin                   | `pnpm new-plugin <camelCase> [description]`        |
| Release pull request         | `pnpm release [plugin...] [--dry-run]`             |

### Layout

- `plugins/<folder>/src`: plugin source. `index.ts(x)` holds `definePlugin`,
  `native.ts` (optional) runs in Electron's main process.
- `plugins/<folder>/tests`: Vitest. Each plugin aliases the Equicord modules it
  imports to `tests/mocks` in its own `vitest.config.ts`.
- `plugins/<folder>/package.json`: version and plugin only dependencies. Shared
  dev tools stay in the root `package.json`.
- `templates/plugin`: copied by `scripts/new-plugin.mjs`, with `__NAME__`,
  `__PASCAL__`, `__KEBAB__` and `__DESCRIPTION__` placeholders.
- `scripts/equicord.mjs`: `setup`, `sync`, `check` against `.equicord/` or
  `EQUICORD_DIR`. It imports its checkout helpers from `cli/src/equicord.mjs`.
- `scripts/release.mjs` (`pnpm release`) opens the release pull request.
  `scripts/publish-releases.mjs` runs in `.github/workflows/release.yml` on
  every push to `main` and tags and publishes what merged. Their pure helpers
  live in `scripts/lib/release.mjs`, tested in `scripts/tests` (Vitest project
  `scripts`). Like `cli/`, they need no dependencies at run time.
- `cli/`: the `pnpm userplugins` installer, a workspace package but not a
  plugin. Plain `.mjs` with JSDoc types (checked by `tsc` with `checkJs`), and
  no runtime dependencies: users run it right after cloning, and CI runs
  `scripts/equicord.mjs` before `pnpm install`.

### Gotchas

- **Only `pnpm equicord:check` fully typechecks plugin code.** Equicord aliases
  don't resolve outside Equicord. A plugin's own `typecheck` script, if any,
  covers only files without those imports (for example
  `agentBridge/src/native.ts`).
- **The folder name is the plugin identity.** It is the Equicord userplugins
  folder, the Vitest project name, the cliff-jumper `name`, and the release tag
  prefix (`agentBridge@0.1.0`). The release workflow maps tags back to folders.
- **`definePlugin({ name: '...' })` must be the first property, as a string
  literal**, and unique across Equicord. Equicord's build parses it.
- **Releases go through a pull request.** `pnpm release` bumps and commits on a
  `release/` branch, and the release workflow tags `<folder>@<version>` and
  attaches `<folder>.zip` after it merges. Never tag or create releases by hand,
  and don't run `cliff-jumper` directly. A version only gets released when its
  `CHANGELOG.md` has a section for it.
- **Files besides `package.json` that carry the version** go in
  `release.versionFiles` of the plugin's `package.json`. `pnpm release` updates
  the version on their lines that end with `// x-release-version`.
- **Only `plugins/*` are plugins.** `cli/` has no release; the release workflow
  rejects tags that don't match a `plugins/` folder. Scope CLI commits as
  `feat(cli): ...`.
- **Scope commits by plugin folder**, like `feat(agentBridge): ...`.
  cliff-jumper only counts commits that touch the plugin.
- **Equicord's own style rules (4 spaces, double quotes) don't apply here.**
  This repo uses its own `.oxlintrc.json` and `.oxfmtrc.json`, and Equicord
  doesn't lint `src/userplugins`.

### AgentBridge

- `native.ts` calls `Vencord.Plugins.plugins.AgentBridge.runTool`, so keep the
  plugin name `AgentBridge`.
- `SERVER_INFO.version` in `src/native.ts` is a declared version file, so
  `pnpm release` updates it. Keep its `// x-release-version` comment.
- MCP changes must keep both eras working: modern requests carry
  `MCP-Protocol-Version: 2026-07-28` plus `_meta`, legacy ones start with
  `initialize`. `tests/native.test.ts` covers both and the official SDK client.
