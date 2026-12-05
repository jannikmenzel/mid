# Architecture

Mid is a Cargo and npm workspace with the shared packages, the template and the apps under `apps/`. Apps depend on the two shared packages and keep only their own domain code.

## mid-core

The Rust crate holds everything the apps build the same way:

- SQLite connection and app state
- Migrations as versioned SQL files
- The `commands!` macro: one list creates the Tauri commands and the MCP tools
- MCP server over stdio and its setup for clients
- Secrets in the system keyring, Android included
- WebDAV sync
- Settings, i18n and the updater
- App lock with PIN and biometrics
- Tauri setup: plugins, window reveal after load, macOS app menu, sync before quitting

Each app hands over one static `Config` with `mid_core::init`: name, slug, identifier, version, migrations, sync kind (`Database` or `Archive` with skipped folders), MCP instructions, tools and hooks, updater URLs and hooks after open and restore. The kit reads it wherever it needs app details, for example for the keyring service, the database file name or the MCP server name.

`commands!` takes one line per command with an access level (`read`, `add`, `write`, `delete`, `app`). Without a flag the function gets `&Connection`, `#[state]` passes `&AppState` to an async function and `#[stateless]` passes nothing. The macro writes the Tauri commands, `TOOLS` for MCP, `dispatch` and `handler()`, which also registers the kit's own commands.

Tools that read-only access or the app's `hidden` hook block do not show up in the MCP tool list. Called anyway, they answer with the reason, so the assistant can tell the user where to allow them.

## mid-ui

The React package holds the design tokens (colors, surfaces, type scale, dark mode) and the building blocks: base elements, fields, overlays, charts, toasts, command palette, lock screen, splash and onboarding.

| | |
| --- | --- |
| ![Kit page](screenshots/kit.webp) | ![Kit in dark mode](screenshots/kit-dark.webp) |
| **Kit** - buttons, tool buttons, delete buttons and menus, grouped by purpose | **Kit** - figures in dark mode: KPIs, amounts, trends and meters |

Apps import it as source, there is no build step. The Vite plugin `midUi()` adds the theme script, the font preload and the splash styles to `index.html` and ships the shared assets. The sky images are rendered per app with `mid-render-sky` from the app's `sky.json`.

## app

The template app wires both packages together. A new app copies `app/`, renames it and adds its own modules, migrations and pages. `scripts/new-app.mjs` does the copy into `apps/<slug>`, see [new-app.md](new-app.md).

## Releases and updates

Each app is released on its own with a tag `<slug>-v<version>`. The release workflow builds the app from its folder, signs it with the keys of the GitHub environment named after the slug and creates a draft release. Publishing the draft copies its `latest.json` to the `gh-pages` branch, which GitHub Pages serves as `https://mid.jannikmenzel.me/<slug>/latest.json`. Installed apps ask only this address, so the downloads could move without an app update.
