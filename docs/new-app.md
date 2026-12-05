# New app

A new app lives in this repository under `apps/<slug>`, next to Midas and Midnight. It is a copy of `app/` and joins the Cargo and npm workspaces, so it builds against the kit in the same checkout.

```
mid/
  crates/mid-core/
  packages/mid-ui/
  app/            template
  apps/atlas/     the new app
```

## 1. Create the app

```sh
npm run new-app -- --name Atlas --identifier app.atlas
npm install
npm run tauri -w apps/atlas -- dev
```

| Option | Example | Used for |
| --- | --- | --- |
| `--name` | `Atlas` | Product name, window title, splash, MCP instructions |
| `--identifier` | `app.atlas` | Bundle id, Android package, keyring service |
| `--slug` | `atlas` | Folder, crate, npm package, MCP server name, data folder variable, tag prefix and update address. Derived from the name if left out |
| `--description` | `Maps for trips` | `package.json`, `Cargo.toml` and the bundle description |

The script copies `app/` to `apps/<slug>`, renames everything listed under "What gets renamed", adds the crate to the workspace in `Cargo.toml` and writes a `CHANGELOG.md` and `README.md` for the app. Git hooks, CI, release workflow, license notices and toolchain come from the repository root.

Paths below are relative to `apps/<slug>`.

## 2. Look and feel

- App icon: replace `src-tauri/app-icon.svg`, then run `npx tauri icon src-tauri/app-icon.svg`. This writes the desktop icons and the Android launcher icons. Delete `src-tauri/icons/ios` unless you ship for iOS.
- Mark: the splash in `index.html` and `src/components/Mark.tsx` draw the same mark. Change both.
- Sky: set the palette and the sun in `sky.json`, then run `npm run sky:render`. It needs `cwebp` (`brew install webp`).
- Android: the splash background colors are in `src-tauri/gen/android/app/src/main/res/values*/colors.xml`.

## 3. Updater

1. Run `npm run tauri signer generate -- -w ~/.tauri/atlas.key`.
2. Put the public key into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`, in place of `REPLACE_WITH_UPDATER_PUBLIC_KEY`.
3. Create a GitHub environment named after the slug and store the private key and its password there as `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. The app asks `https://mid.jannikmenzel.me/<slug>/latest.json` for updates. The release workflow writes that file. Android takes the APK link from it, `apk` in `CONFIG.updater` is only used when that link is missing.

A release starts with a tag `<slug>-v<version>`, for example `atlas-v0.1.0`. The release notes come from the app's `CHANGELOG.md`.

The key must stay the same for the lifetime of the app, otherwise installed apps can no longer update. In development, `MID_FAKE_UPDATE=0.2.0 npm run tauri -w apps/atlas -- dev` offers a fake version instead of asking for updates.

## 4. Android

The Android project in `src-tauri/gen/android` is part of the template and already renamed. For signed builds, create a keystore and add it to the app's environment as `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEY_PASSWORD`. The release workflow expects the key alias `release`. For local builds, write `src-tauri/gen/android/keystore.properties`, which Git ignores:

```properties
storeFile=/path/to/release.jks
keyAlias=release
password=your-keystore-password
```

## 5. MCP

- The server name is the slug, the binary is `src-tauri/src/bin/<slug>-mcp.rs`.
- It reads the database from the app's data folder, so start the app once before using it. `<SLUG>_DATA_DIR` points it somewhere else, for example `ATLAS_DATA_DIR`.
- `MCP_INSTRUCTIONS` in `src-tauri/src/lib.rs` tells clients what the app is. Rewrite it once the app has its own data.
- The settings page shows the command for Claude Code and installs the server in Claude Desktop.

## 6. Replace the example

The notes module shows every layer once. Keep it as a pattern until your first module works, then remove it.

<img src="screenshots/notes.webp" alt="Notes example of the template app with search and a list of notes in a card" />

| Layer | Notes example |
| --- | --- |
| Migration | `src-tauri/migrations/0.1.0.sql`, listed in `migrations` in `CONFIG` |
| Rust module | `src-tauri/src/notes.rs` with its tests |
| Commands | the `notes::` lines in `src-tauri/src/commands.rs` |
| Full writes | `full_writes` in `CONFIG`, for MCP updates that must send the whole record |
| Frontend API | `notes` in `src/lib/api.ts` |
| Page and route | `src/pages/Notes.tsx`, `Route` in `src/lib/app.ts`, the rail and palette entries in `src/App.tsx` |
| Strings | `src/lib/i18n.de.ts` |

The `Kit` page is a showcase of the building blocks. Remove its route before the first release.

Each line in `commands!` becomes a Tauri command and an MCP tool:

```rust
mid_core::commands! {
    read notes::list_notes(search: Option<String>) -> Vec<Note>, "Lists notes.";
    #[state] write files::import(path: String) -> i64, "Imports a file.";
    #[stateless] read places::suggest(query: String) -> Vec<String>, "Suggests places.";
}
```

- Access levels: `read`, `add`, `write`, `delete` and `app`. `app` stays inside the app and is never offered over MCP. With read-only access, MCP offers only `read`.
- Without a flag the function takes `&Connection`. `#[state]` passes `&AppState` to an async function, `#[stateless]` passes nothing.
- Tauri commands of your own that need the `AppHandle` go into `@extra { ... }` at the end of the list. They are registered in `handler()` but are not MCP tools.
- Schema changes go into a new file named after the version that ships it, added at the end of `migrations`. Never edit a migration that has shipped.

## What gets renamed

The script does this. Without it, change these places by hand.

| Value | Places |
| --- | --- |
| Name `Mid App` | `tauri.conf.json` (`productName`, window title), `CONFIG.name`, `APP_NAME` in `src/lib/i18n.ts`, `index.html`, `about.hbs`, Android `strings.xml` |
| Identifier `app.mid.template` | `tauri.conf.json`, `CONFIG.identifier`, `namespace` and `applicationId` in `gen/android/app/build.gradle.kts`, the package in `MainActivity.kt` and its folder |
| Slug `mid-app` | `package.json`, crate name, `default-run` and the lib name `mid_app_lib` in `src-tauri/Cargo.toml`, `main.rs`, the MCP binary and its file name, `CONFIG.slug`, Android theme `Theme.mid_app` |
| Slug in addresses | updater endpoint in `tauri.conf.json` and `CONFIG.updater` |

`CONFIG` must match `tauri.conf.json` in name, identifier and version. A test in `src-tauri/src/lib.rs` checks this.

## How the app finds the kit

- Rust: `mid-core.workspace = true`. The crate is a member of the workspace in the root `Cargo.toml` and shares its `Cargo.lock`.
- npm: `"@mid/ui": "*"` resolves to `packages/mid-ui` through the npm workspaces. There is one `package-lock.json` and one `node_modules` at the root.
- CI checks every app on each push. A change to the kit and its use in the apps go into the same commit.
