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
- Tauri setup: plugins, window size and position from the last time, window reveal after load, macOS app menu, sync before quitting
- Shared domain helpers: recurring schedules in `schedule`, date and number parsers in `util`

Each app hands over one static `Config` with `mid_core::init`: name, slug, identifier, version, migrations, sync kind (`Database`, `Archive` with skipped folders or `Records` with a list of tables and optionally files), MCP instructions, tools and hooks, updater URLs and hooks after open and restore. The kit reads it wherever it needs app details, for example for the keyring service, the database file name or the MCP server name.

`commands!` takes one line per command with an access level (`read`, `add`, `write`, `delete`, `app`). Without a flag the function gets `&Connection`, `#[state]` passes `&AppState` to an async function and `#[stateless]` passes nothing. The macro writes the Tauri commands, `TOOLS` for MCP, `dispatch` and `handler()`, which also registers the kit's own commands.

Tools that read-only access or the app's `hidden` hook block do not show up in the MCP tool list. Called anyway, they answer with the reason, so the assistant can tell the user where to allow them.

`full_writes` lists the MCP updates that must send the whole record. `FullWrite::new(tool, arg)` checks updates with an `id`, `.key(...)` names another key, `.always()` checks every call and `.optional(...)` lists fields that may be left out. `access_options` adds switches of the app's own to the MCP access, for example `private` in Midnight. The app reads them with `mid_core::mcp::access(state).is("private")`.

`Hooks.quit` is for apps that keep running in the background. The kit then offers "Quit" and "Quit Completely" in the app menu and calls the hook when the main window closes.

### Sync kinds

`Database` sends the whole database. `Archive` sends the database and the files folder. In both, a change on both sides is a conflict and the user picks one.

`untracked` lists data that causes no conflict, like prices the app can fetch again or file paths that differ per device: `Untracked::Rows(table, condition)` for rows, `Untracked::Columns(table, names)` for columns. It is still synced. If one side changed nothing else, the other side wins without asking. Only list data whose loss does not matter.

`useAutoSync` syncs on start, when the app goes to the background or comes back and 10 seconds after the last change. A change uploads the whole snapshot each time, with `Archive` including all files. An app with large files passes a longer delay, Midnight waits 2 minutes.

`Records` merges row by row and never reports a conflict. It is made for apps used on several devices at once. Only the listed tables are synced. Other tables, settings included, stay on the device and are emptied in the upload. `after_restore` does not run. Whenever the data differs from the server, the server snapshot is merged before uploading.

Every listed table needs these columns:

```sql
id TEXT PRIMARY KEY NOT NULL,
updated_at TEXT NOT NULL,
deleted INTEGER NOT NULL DEFAULT 0
```

The app follows these rules:

- Set `updated_at` with `records::stamp(previous)` on every change. Other formats do not sort correctly
- Delete with `records::tombstone`, never with `DELETE`. It blanks every column that is not listed to be kept
- Use random ids, `util::new_id`. Rows seeded by a migration need fixed ids and a fixed `updated_at`. An id made of its content is right where two devices mean the same thing, like a property of a page in Midashi
- No unique constraints besides `id`, and no triggers that change synced rows. A trigger may write to tables that are not synced, Midashi fills its history that way
- Migrations must not depend on rows in tables that are not synced
- Rows that must lose against any edit, like imported data or defaults, start with a fixed early `updated_at`

The newer `updated_at` wins. On a tie the deletion wins. Before a merge changes anything a backup `before-merge` is written, at most one per day (UTC), and the last 7 are kept.

A snapshot is rejected as a whole if a value does not fit the column type or `NOT NULL` of the local table, if `updated_at` has another format or lies more than a day in the future, or if `deleted` is not 0 or 1. A damaged snapshot on the server blocks the sync. Removing `manifest.json` there fixes it, the next sync uploads again.

`SyncKind::records(TABLES)` is the plain form. The field `files` adds files next to the database. It returns the id and SHA-256 of every file the database refers to. Each is stored once as `file-<id>` and never changes. Uploads send files before the snapshot, downloads check the SHA-256. A file that is missing on the server or damaged is left out and fetched by a later sync. A file the server refuses does not hold back the rest, the sync reports it at the end. A file that is no longer listed is deleted on the server and the device, so an app should keep listing it for a while, Midashi does for 30 days

### Encryption

Every sync is encrypted, whatever its kind. The app asks for a passphrase of at least 10 characters. Argon2id derives the key, XChaCha20-Poly1305 encrypts the snapshot, the manifest and every file, bound to its name. Only the salt and a check value in `manifest.json` stay readable. The key is in the system keyring.

A wrong passphrase or altered data stops the sync before anything is changed. The server can still withhold data or offer an older snapshot. With `Database` and `Archive` a version lower than the last one seen is a conflict, with `Records` newer rows on a device win against it. A new device cannot tell. There is no way to recover a lost passphrase or change it in place, a new one needs an empty folder.

Older versions of Midas, Midnight and Midori synced without encryption. After the update the sync pauses until `SyncPassphrase` or the settings get a passphrase. The first sync then takes over the open data, uploads it encrypted and deletes the open snapshots. Only a device that already synced with the folder does this, and only until its first encrypted sync. After that open data is refused. Older app versions cannot read the encrypted `manifest.json` and stop with an error instead of overwriting it.

## mid-ui

The React package holds the design tokens (colors, surfaces, type scale, dark mode) and the building blocks: base elements, fields, overlays, charts, toasts, command palette, lock screen, splash and onboarding.

`App.tsx` of each app starts with the same hooks: `useAppSettings` loads the settings, saves changes one after another with `update` and switches the language, `useAppLock` handles the PIN lock, `useAppShortcuts` adds ⌘K and ⌘⇧H, `useRoutes` keeps route and history, with `deep` as third argument every page is a step of its own and `useSplash` hides the splash once the app is ready. `AppShell` draws the header, rail and tab bar around the page. Apps pass `updateSettings` on in their context, settings pages use it for every change.

The first start is built from `OnboardingWelcome`, `OnboardingScreen` for each step and `OnboardingDone`, with `useSteps` for the order. Settings pages start with `AppearanceCard` and add cards of their own. Large numbers use the classes `FIGURE` and `FIGURE_LG`.

Pages load their data with `useQuery` and the queries in the app's `lib/queries.ts`. After a change the app calls `dataChanged()`, and every open view reloads through `useDataChanged`. A sync that downloads data does the same.

Apps import it as source, there is no build step. The Vite plugin `midUi()` adds the theme script, the font preload and the splash styles to `index.html` and ships the shared assets. The sky images are rendered per app with `mid-render-sky` from the app's `sky.json`. The start page of the site has its own rainbow sky in `site/sky.json`: `bands` lists its colors from left to right, `depth` darkens the gaps between the clouds.

## app

The template app wires both packages together. A new app copies `app/`, renames it and adds its own modules, migrations and pages. `scripts/new-app.mjs` does the copy into `apps/<slug>`, see [new-app.md](new-app.md).

## Releases and updates

Each app is released on its own with a tag `<slug>-v<version>`. The release workflow builds the app from its folder, signs it with the keys of the GitHub environment named after the slug and creates a draft release. Publishing the draft copies its `latest.json` to the `gh-pages` branch, which GitHub Pages serves as `https://mid.jannikmenzel.me/<slug>/latest.json`. Installed apps ask only this address, so the downloads could move without an app update.

On Android the app downloads the APK named in `latest.json` itself, checks it against the `sha256` next to it and hands it to the system installer. The Kotlin part lives in `crates/mid-core/android` and is linked into every app as the Tauri plugin `mid`. The first time, Android asks to allow installing apps for the app. From Android 12 on, later updates install without asking, older versions show the system dialog. The app closes during the install. Android 17 opens it again afterwards, on older versions it may have to be opened by hand.

## App data

The workflow `data.yml` builds files that apps download on demand, once a month or started by hand. Each file is an entry in its matrix with `app`, `name`, `tag`, `title`, `source` and `notes`. A new one needs an entry and a script, not a new workflow:

- `apps/<app>/scripts/<name>.py <source file> <folder>` writes `<name>-<YYYY-MM-DD>.<ending>` and the manifest `<name>.json` with format, date, file name and SHA-256. It fails when the result looks incomplete, so nothing broken is published.
- `<name>_test.py` next to it runs in CI.

The files go to the prerelease `tag`, named `<app>-<name>`, the manifest last. A new format gets a new tag, so older app versions keep working. The last two files are kept, so a running download still finds its file. The app reads `https://github.com/jannikmenzel/mid/releases/download/<tag>/<name>.json`, checks the download with `download::copy_checked` and shows the source and license of the data.

## site

The website at `https://mid.jannikmenzel.me` is an Astro site in `site/`. German pages are at `/`, English pages at `/en/`, the texts are in `site/src/i18n`. It uses `@mid/ui/tokens.css` and the `midUi()` Vite plugin for colors, sky, grain and the theme script. Screenshots, sky images and icons come straight from `apps/*`. Each app's page is described in `site/src/data/apps.ts`. With `released: false` the page shows that the app is in development instead of downloads. Set it to `true` with the first release.

Download buttons first link to the app's releases. A small script then reads `/<slug>/latest.json` and puts in the version and direct links. A release needs no new build of the site.

The workflow `site.yml` builds the site on pushes to `main` and copies it to `gh-pages` with `rsync --delete`. The `latest.json` files are kept. The build job only reads, the job that pushes runs no npm. If `updates.yml` pushed in the meantime, both workflows rebase on `gh-pages` and push again.
