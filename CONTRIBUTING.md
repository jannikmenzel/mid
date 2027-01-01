# Contributing

Thanks for your interest in Midas, Midnight and Midori! Bug reports, ideas and pull requests are welcome. The apps and their shared kit live in this repository, so one guide covers all of them. App details are in [apps/midas/CONTRIBUTING.md](apps/midas/CONTRIBUTING.md), [apps/midnight/CONTRIBUTING.md](apps/midnight/CONTRIBUTING.md) and [apps/midori/CONTRIBUTING.md](apps/midori/CONTRIBUTING.md).

## Before you start

- For larger changes, please open an issue first so we can agree on the approach.
- Never attach real data or other personal information to issues or pull requests. Test data is made up.
- Code that only one app needs stays in that app. The kit takes it once a second app needs it.

## Setup

Requirements: Node 20+ and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system. The Rust version is pinned in `rust-toolchain.toml` and installed automatically by `rustup`. Android needs Android Studio with the NDK, and `ANDROID_HOME`, `NDK_HOME` and `JAVA_HOME` set.

```bash
npm install
npm run midas
npm run midnight
npm run midori
npm run midashi
npm run midmark
npm run tauri dev
```

The last one starts the template app. In RustRover and other JetBrains IDEs the same commands are ready as run configurations from `.run/`. `npm install` also sets up the Git hooks. Before each commit they run the checks below except `cargo test`.

Passwords and PINs live in one keychain entry per app. On macOS, debug builds reach it through `/usr/bin/security`, because the keychain ties access to the hash of each build. macOS asks once, and "Always Allow" keeps working across rebuilds.

In development, `MID_FAKE_UPDATE=0.2.0 npm run midas` offers a fake version at startup and on **Check now** instead of asking for updates. The same works for every app.

## Workflow

`main` is always ready to release. Work happens on short branches, one topic each, and reaches `main` through a pull request.

**Branches** are named `<type>/<scope>-<topic>`, for example `feat/midas-bank-sync`, `fix/midnight-invoice-pdf` or `chore/core-tauri-2-14`.

**Commit messages** follow [Conventional Commits](https://www.conventionalcommits.org): `<type>(<scope>): <what changes>`, short, in English and in the present tense.

| Scope | For changes to | Example |
| --- | --- | --- |
| `midas`, `midnight`, `midori`, `midashi`, `midmark` | One app, optionally with its area | `fix(midas/import): keep the column order of Sparkasse files` |
| `core` | `crates/mid-core` | `feat(core/sync): retry after a lost connection` |
| `ui` | `packages/mid-ui` | `fix(ui/charts): round the last bar` |
| `template` | `app/` | `feat(template): show the sync card` |
| none | The repository as a whole | `ci: build Android only when it changed` |

Types are `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `style`, `build`, `ci` and `chore`. A change to the kit that needs the apps to follow goes into one commit with both.

**Pull requests** carry a title in the same form, because it becomes the commit message on `main`. CI must be green before merging. Pull requests are squashed into one commit, and the branch is deleted afterwards.

**Changelogs** get a line for every change users notice: under `Unreleased` in `apps/<app>/CHANGELOG.md` for an app, under the day's date in `CHANGELOG.md` for the kit. The kit has no versions, it ships with the next app release.

## Checks

Please make sure these pass before opening a pull request. CI runs the same checks, plus the e-invoice validation for Midnight and an Android build of Midas, Midori, Midashi and the template. It only runs what a change since the last green commit can affect, see `scripts/ci-scope.sh`.

```bash
npm run typecheck
npm test
cargo fmt --all --check
cargo clippy --all-targets -- -D warnings
cargo test
```

The third-party license notices bundled with each app are generated during the release build. To inspect them locally, install [cargo-about](https://github.com/EmbarkStudios/cargo-about) and pass the app folder:

```bash
cargo install cargo-about --locked --features cli
scripts/third_party_notices.sh THIRD_PARTY_NOTICES.txt apps/midas
```

## Code layout

- `apps/` holds Midas, Midnight, Midori, Midashi and Midmark. Each has its own migrations, commands, pages, `CHANGELOG.md` and `README.md`.
- `crates/mid-core` is the Rust base. Each app passes its `Config` once through `mid_core::init`, the kit reads name, migrations, sync kind, MCP tools and updater URLs from it.
- `packages/mid-ui` is the React kit: tokens, styles, components and the Vite plugin `midUi()` that serves the splash, fonts and theme script.
- `app/` is the template with onboarding, settings and an empty home page. Keep it working, it is what new apps start from.
- Kit strings are in `packages/mid-ui/src/lib/i18n.de.ts`. Apps add their own with `registerMessages`.

## Releases

Each app has its own versions and tags: `midas-v0.9.0`, `midnight-v0.4.0`.

1. Raise the version in `apps/<app>/package.json`, `apps/<app>/src-tauri/Cargo.toml` and `apps/<app>/src-tauri/tauri.conf.json`, then run `npm install` and `cargo check` to update the lock files.
2. Turn `Unreleased` in the app's `CHANGELOG.md` into the new version with today's date.
3. Commit as `chore(<app>/release): 0.9.0`, tag it as `<app>-v0.9.0` and push both.
4. The release workflow builds macOS, Windows, Linux and, if the app has an Android project, Android, and creates a draft release with the changelog section as notes.
5. Check the draft and publish it. Its `latest.json` then goes to `https://mid.jannikmenzel.me/<app>/latest.json`, where installed apps look for updates.

The keys live in a GitHub environment named after the app:

| Name | Kind | Content |
| --- | --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Secret | Private key that signs the desktop updates, created with `npm run tauri signer generate` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Secret | Its password |
| `ANDROID_KEYSTORE_BASE64` | Secret | The Android keystore, base64 encoded |
| `ANDROID_KEY_PASSWORD` | Secret | Password of the keystore and its key |
| `ANDROID_KEY_ALIAS` | Variable | Alias of the key, `release` if not set |

The public updater key is in `plugins.updater.pubkey` in the app's `tauri.conf.json`. Both keys must stay the same for the lifetime of an app, otherwise installed apps can no longer update.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).
