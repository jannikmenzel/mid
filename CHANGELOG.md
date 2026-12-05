# Changelog

## Unreleased

First version of the shared core, the UI kit and the app template.

- `mid-core`: SQLite with migrations and backups, settings, i18n, secrets in the system keychain (in memory for tests with `memory-secrets`), app lock with PIN and biometrics, WebDAV sync, updater and the Tauri setup for desktop and Android
- `mid-core`: `commands!` declares Tauri commands and MCP tools in one place, with access levels, a read-only mode and hooks for app-specific rules
- `@mid/ui`: design tokens, light and dark theme with sky and grain, fields, overlays, charts, figures, command palette, lock screen, onboarding and cards for settings, updates, sync and MCP
- `@mid/ui`: the Vite plugin `midUi()` and `mid-render-sky` for the sky images
- Template app with onboarding, settings, a notes example, a Kit page with every building block, an MCP binary and the Android project
- Midas and Midnight live in `apps/` with their history. Each app has its own release tags, updates come from `mid.jannikmenzel.me`
- Tooling: `scripts/new-app.mjs`, Git hooks, CI, release workflow that adds the APK link to `latest.json` and license notices
