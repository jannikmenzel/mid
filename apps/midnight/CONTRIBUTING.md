# Contributing to Midnight

Midnight lives in `apps/midnight`. Setup, workflow, checks and releases work the same for every app and are described in the [main guide](../../CONTRIBUTING.md). This page covers what is special about Midnight. Please never attach real invoices, receipts, tax data or other personal information to issues or pull requests.

## Running

LaTeX (`xelatex` from MacTeX, MiKTeX or TeX Live) is required to create invoice and timesheet PDFs. Run this from the repository root:

```bash
npm run midnight
```

## Code layout

Paths below are relative to `apps/midnight`.

- The database schema lives in `src-tauri/migrations/`. Every schema change goes into a new file named after the version that ships it and is registered in `ALL` in `src-tauri/src/migrations.rs`.
- Backend commands are registered in `src-tauri/src/commands.rs`. Each entry there becomes both a Tauri command and an MCP tool.
- `scripts/demo-data.mjs` fills a data folder with fictional data for screenshots.

To run the MCP server from source against a separate data folder:

```bash
cargo build --release --bin midnight-mcp
claude mcp add midnight -e MIDNIGHT_DATA_DIR=/path/to/demo -- "$PWD/target/release/midnight-mcp"
```

## Releases

Midnight has no Android build, so the `midnight` environment only holds `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](../../LICENSE).
