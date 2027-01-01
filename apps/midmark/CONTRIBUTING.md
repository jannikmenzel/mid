# Contributing to Midmark

Midmark lives in `apps/midmark`. Setup, workflow, checks and releases work the same for every app and are described in the [main guide](../../CONTRIBUTING.md). This page covers what is special about Midmark. Please never attach your own notes to issues or pull requests.

## Running

Run this from the repository root:

```bash
npm run midmark
```

## Code layout

Paths below are relative to `apps/midmark`.

- The files are the original. The database mirrors them for search, history and sync. `src-tauri/src/vault.rs` is the only place that touches the notes, apart from Git. It refuses paths that leave it or start with a dot.
- `src-tauri/src/mirror.rs` compares folder and database. `refresh_vault` runs when the window gets the focus and every 5 seconds while it is visible. There is no file watcher.
- `src-tauri/src/git.rs` runs the installed Git if the folder has a `.git`. It does nothing on its own except read the status. Discarding a change mirrors the note first, so its text stays in the history. A pull that collides is taken back, so no conflict marks end up in a note. Filters set in the repository itself are refused, because reading the status would run them.
- `notes` and `attachments` are synced, all other tables stay on the device. The id of a row is made of its path, so two devices with the same file agree on it. `before_sync` takes in the files, `after_sync` writes what arrived.
- If more than a few files are gone at once, `refresh_vault` reports them as missing instead of deleting them. `accept_missing` confirms it.
- `save_note` gets the version the text is based on. If the file changed since then, nothing is saved and the app asks. `src/lib/document.ts` handles this for the editor. While a note is renamed, moved or deleted, `freeze` keeps its editor from taking text.
- `versions` is filled by a trigger on `notes`. Saves of this device within 10 minutes share one entry, a text from elsewhere is always kept.
- A note has to come back byte for byte, line ends included. The editor works with `\n`, `textOf` puts Windows line ends back. `src/editor/editor.test.ts` checks this.
- `src/editor/syntax.ts` adds the syntax of Obsidian to the Markdown parser. `preview.ts` decides what is hidden or drawn, the drawn parts are in `widgets.tsx`, `tableWidget.ts` and `pdf.ts`.
- `src/editor/tikzEngine.ts` runs TeX as WebAssembly in a worker. TeX, its packages and fonts come from `node-tikzjax`, nothing is loaded from the network. The CSP allows `wasm-unsafe-eval` for it.
- Links are resolved twice, in `src/lib/places.ts` for the app and in Rust for backlinks and renames. Both need the same rules.
- Tauri's CSP blocks injected styles without its nonce. `src/lib/nonce.ts` reads it for CodeMirror.
- Formulas in the text are `inline-block`. WebKit draws inline ones in the wrong place once text before them wraps, Chrome does not.
- `src/test-backend.ts` stands in for the Rust side in the frontend tests.

## Demo data

`scripts/demo-data.mjs` writes a few fictional notes into a new folder. A second identifier gives the app its own data folder:

```bash
node apps/midmark/scripts/demo-data.mjs "$HOME/midmark-demo"
npm run midmark -- --config '{"identifier":"app.midmark.demo"}'
```

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](../../LICENSE).
