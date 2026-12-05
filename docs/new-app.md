# New app

A new app is a copy of `app/` in its own repository next to `mid`. It uses `mid-core` and `@mid/ui` from the `mid` checkout through relative paths, so a fix in the kit reaches the app with the next build.

```
RustroverProjects/
  mid/      kit and template
  atlas/    the new app
```

## 1. Create the app

```sh
cd mid
npm run new-app -- ../atlas --name Atlas --identifier app.atlas --repo you/atlas
```

| Option | Example | Used for |
| --- | --- | --- |
| `--name` | `Atlas` | Product name, window title, splash, MCP instructions |
| `--identifier` | `app.atlas` | Bundle id, Android package, keyring service |
| `--slug` | `atlas` | Crate, npm package, MCP server name, data folder variable. Derived from the name if left out |
| `--repo` | `you/atlas` | Updater endpoint, release links, license notice. `OWNER/REPO` stays as placeholder if left out |
| `--description` | `Maps for trips` | `package.json`, `Cargo.toml` and the bundle description |

The script copies `app/` flat into the new folder, so the app has `src/` and `src-tauri/` at the top. It renames everything listed under "What gets renamed", writes its own Cargo workspace and `package.json` that point at `mid`, and copies the tooling: Git hooks, CI, release workflow, issue and PR templates, license notices, `Cargo.lock`, `.editorconfig`, `rust-toolchain.toml` and `LICENSE`.

Then:

```sh
cd ../atlas
git init
npm install
npm run tauri dev
```

`npm install` also sets up the Git hooks. Commit `package-lock.json` and `Cargo.lock`, CI installs with `--locked`.

## 2. Look and feel

- App icon: replace `src-tauri/app-icon.svg`, then run `npx tauri icon src-tauri/app-icon.svg`. This writes the desktop icons and the Android launcher icons. Delete `src-tauri/icons/ios` unless you ship for iOS.
- Mark: the splash in `index.html` and `src/components/Mark.tsx` draw the same mark. Change both.
- Sky: set the palette and the sun in `sky.json`, then run `npm run sky:render`. It needs `cwebp` (`brew install webp`).
- Android: the splash background colors are in `src-tauri/gen/android/app/src/main/res/values*/colors.xml`.

## 3. Updater

1. Run `npm run tauri signer generate -- -w ~/.tauri/atlas.key`.
2. Put the public key into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`, in place of `REPLACE_WITH_UPDATER_PUBLIC_KEY`.
3. Store the private key and its password as the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. Check `updater` in `CONFIG` in `src-tauri/src/lib.rs`. `latest` must be the same URL as the endpoint in `tauri.conf.json`, Android takes the APK link from `latest.json`, the release workflow adds it there. `apk` with `{version}` as placeholder is only used when that link is missing.

The key must stay the same for the lifetime of the app, otherwise installed apps can no longer update. In development, `MID_FAKE_UPDATE=0.2.0 npm run tauri dev` offers a fake version instead of asking GitHub.

## 4. Android

The Android project in `src-tauri/gen/android` is part of the template and already renamed. For signed builds, create a keystore and add it as the secrets `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEY_PASSWORD`. The release workflow expects the key alias `release`. For local builds, write `src-tauri/gen/android/keystore.properties`, which Git ignores:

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
| Repo `OWNER/REPO` | updater endpoint, `CONFIG.updater`, `about.hbs`. The security link in `.github/ISSUE_TEMPLATE/config.yml` points at `mid` and changes too |

`CONFIG` must match `tauri.conf.json` in name, identifier and version. A test in `src-tauri/src/lib.rs` checks this.

## How the app finds the kit

- Rust: `mid-core = { path = "../mid/crates/mid-core" }` in `[workspace.dependencies]` of the app's `Cargo.toml`. The other shared versions are copied from `mid` and should stay in step with it.
- npm: `"@mid/ui": "file:../mid/packages/mid-ui"`. The kit's own dependencies come from `mid/node_modules`, so run `npm install` in `mid` too. `resolve.dedupe` in `vite.config.ts` and `vitest.config.ts` makes sure there is only one React.
- CI: the workflows clone `mid` next to the app before installing. Pin a tag there if a release must not pick up kit changes.
