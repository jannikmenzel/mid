# Contributing to Midashi

Midashi lives in `apps/midashi`. Setup, workflow, checks and releases work the same for every app and are described in the [main guide](../../CONTRIBUTING.md). This page covers what is special about Midashi. Please never attach your own notes to issues or pull requests.

## Running

Run these from the repository root:

```bash
npm run midashi
npm run tauri -w apps/midashi -- android dev
```

## Code layout

Paths below are relative to `apps/midashi`.

- The database schema lives in `src-tauri/migrations/`. Every schema change goes into a new file named after the version that ships it and is registered in `ALL` in `src-tauri/src/migrations.rs`.
- Backend commands are registered in `src-tauri/src/commands.rs`. Lines with `app` are not offered over MCP.
- Midashi syncs row by row with files and encryption. The rules are in [docs/architecture.md](../../docs/architecture.md#sync-kinds).
- `save_body` gets the version the text is based on. If the page changed since then, nothing is saved and the app asks. `src/lib/document.ts` handles this for the editor.
- `versions` is filled by a trigger on `bodies` and stays on the device. `search` and `links` are brought up to date right before they are read.
- Before the app closes, `leave` in `mid-core` waits up to three seconds until `lib/leave.ts` in the kit has saved what is still open. A field that saves with a delay or on blur registers with `useBeforeLeave`.
- A file no page uses anymore is marked as deleted first and removed after 30 days. If another device linked it in the meantime, `for_sync` brings it back.
- `src/editor/markdown.ts` converts between Markdown and the editor. What the editor does not know becomes a `raw` block and is written back word for word. A new block type needs an example in `markdown.test.ts` and a place in its random pages. `VITE_MARKDOWN_RUNS=9000` runs more of them.
- Column widths of a simple table are a comment in front of it, `<!-- widths: 120 auto 200 -->`. The formulas below it are another one, `<!-- totals: ["","SUM([])"] -->`. `[]` is the own column.
- Columns are the lines `<!-- columns: 50 50 -->`, `<!-- column -->` and `<!-- /columns -->` around their blocks. New comments of this kind belong in `HIDDEN` in `search.rs`.
- A picture keeps its width in the name, `![Plan|400](midashi://file/<id>)`.
- KaTeX, Mermaid and the code colors are loaded when a page needs them. Mermaid diagrams are shown as pictures, so nothing in them can run.
- Tauri's CSP blocks the styles Tiptap injects, so they are in `src/editor/editor.css`. Its rules leave out `.database`, because databases use the components of the app.
- Pages, types and properties belong to a space. `nav` holds the navigation of a space. An entry whose page, type or view is gone is hidden, not deleted, so it is back when the page is restored.
- A view belongs to a type or, with `block_id`, to a database in a page. The page only holds the line `[Name](midashi://database/<block_id>)`. Two pages with the same line show the same views, templates use that. The views are deleted once no page and no template has the line.
- The filter value `this` stands for the page a database is in, `today`, `today+7` and `today-7` for days. `defaultsOf` in `src/lib/rows.ts` fills a new row so that it matches the filter.
- `nest` in a table view is a relation to the same type. `treeOf` in `src/lib/rows.ts` builds the subrows. Filters, groups and totals apply to the main rows, subrows always come along, and a row whose parent is not shown is a main row.
- `src/lib/formula.ts` calculates all formulas. `src-tauri/src/formula.rs` only checks what comes over MCP and turns names of columns into ids. A new function also goes into `src-tauri/data/functions.json`.
- `src-tauri/src/checks.rs` checks views, types, properties and navigation before they are saved over MCP. The app itself is not checked, so views with deleted properties stay editable.
- The line below a key figure (`note`) is text with formulas in braces, `of {SUM([<property id>])} credits`.
- Icons are Lucide names, optionally with a color: `book-open:info`. `src/lib/icons.ts` loads them and holds the German search words.
- `src/test-backend.ts` stands in for the Rust side in the frontend tests.

## Demo data

`scripts/demo-data.mjs` writes a database with fictional pages. It replaces the file at that path, so never point it at your own data. The app has no variable for its data folder, a second identifier gives it one of its own. On macOS:

```bash
DEMO="$HOME/Library/Application Support/app.midashi.demo"
node apps/midashi/scripts/demo-data.mjs "$DEMO/midashi.db"
npm run midashi -- --config '{"identifier":"app.midashi.demo"}'
```

To run the MCP server from source against the same folder:

```bash
cargo build --release --bin midashi-mcp
claude mcp add midashi -e MIDASHI_DATA_DIR="$DEMO" -- "$PWD/target/release/midashi-mcp"
```

## Releases

To build the Android APK locally:

```bash
npm run tauri -w apps/midashi -- android build --apk --target aarch64
```

The APK lands in `src-tauri/gen/android/app/build/outputs/apk/universal/release/`. Without a key it is unsigned and Android refuses it. Signing works as described for [Midas](../midas/CONTRIBUTING.md#releases).

Android's cloud backup skips Midashi data. The direct transfer to a new phone includes it.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](../../LICENSE).
