<div align="center">

<img src="src-tauri/icons/icon.png" alt="Midashi" width="112" />

# Midashi

**Pages, types and links in one local app for phone and desktop.**

[![CI](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml/badge.svg)](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midashi-v*)](https://github.com/jannikmenzel/mid/releases?q=midashi&expanded=true) [![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](../../LICENSE) [![Platform: macOS, Windows, Linux, Android](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android-lightgrey.svg)](#installation) [![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jannikmenzel)

</div>

Midashi keeps notes, tasks and projects as linked pages in a database on your device. It is the notes sibling of [Midas](../midas), [Midnight](../midnight) and [Midori](../midori).

<img src="docs/screenshots/overview.webp" alt="Midashi home page of a space with its navigation, open tasks in a table and books on shelves" />

## Features

| Area | What it covers |
| --- | --- |
| Spaces | Separate areas with their own pages, types, home page and navigation. You sort the navigation yourself, with groups |
| Editor | Headings, lists, checklists, tables, callouts, toggles, code in color, LaTeX formulas, Mermaid diagrams, columns, images and files. `/` inserts a block |
| Databases | Inside any page, each with its own views. Rows are pages, cells are edited in place |
| Links | `@` or `[[` links a page or creates one. Every page shows what links to it |
| Types | Own types with properties and a template: text, number, date with time, checkbox, select, web address, files and relations to other pages |
| Views | Table, list, board, calendar, gallery, timeline, chart or key figure, with saved filters, sorting, groups, subrows, calculations and visible properties. The filter "This page" shows only what belongs to the open page |
| Icons | All Lucide icons in eight colors |
| Search | Titles and texts of all pages with ⌘K / Ctrl+K |
| History | Up to 50 earlier texts per page, kept on the device, and a trash |
| Import and export | Markdown files, ZIPs from other apps and Midashi's own ZIP |
| Other | App lock, encrypted sync over WebDAV, MCP server, light and dark theme, English and German, Android |

## Screenshots

| | |
| --- | --- |
| ![Page](docs/screenshots/page.webp) | ![Formulas and diagrams](docs/screenshots/editor.webp) |
| **Page** - text, checklist and a database in one place | **Formulas and diagrams** - LaTeX, Mermaid and columns |
| ![Board](docs/screenshots/board.webp) | ![Timeline](docs/screenshots/timeline.webp) |
| **Board** - tasks by status | **Timeline** - the same tasks with start and due date |
| ![Table](docs/screenshots/table.webp) | ![Chart](docs/screenshots/chart.webp) |
| **Table** - an own type with its properties, sum and average | **Chart** - pages read per month |
| ![Search](docs/screenshots/search.webp) | |
| **Search** - titles and texts of all pages, the open one first | |

All screenshots show fictional demo data.

## Installation

All downloads are on [Releases](https://github.com/jannikmenzel/mid/releases?q=midashi&expanded=true).

- **macOS:** open the `.dmg` for Apple Silicon (`aarch64`) or Intel (`x64`) and drag Midashi into **Applications**. The app is not notarized, so allow it once under **System Settings / Privacy & Security / Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/Midashi.app`.
- **Windows:** run the `x64-setup.exe` or the `.msi`. The installer is not signed, so click **More info / Run anyway** if SmartScreen warns.
- **Linux:** make the `.AppImage` executable with `chmod +x`, or install the `.deb` with `sudo apt install ./Midashi_*_amd64.deb`.
- **Android:** open the `android_aarch64.apk` on the phone and allow installs from your browser or file manager once.

Midashi offers new versions by itself. This can be turned off in **Settings / General / Updates**.

## Data

Everything is in the database `midashi.db` and the folder `files` next to it:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/app.midashi/` |
| Windows | `%APPDATA%\app.midashi\` |
| Linux | `~/.local/share/app.midashi/` |

Texts are plain Markdown. Links to pages are `[Title](midashi://page/<id>)`, files are `![Name](midashi://file/<id>)`. A database in a page is a line with `[Name](midashi://database/<id>)`. The text of a link does not follow when a page is renamed. Images from the web are not loaded, their address is shown instead.

## Sync

Sync is off until you enter a WebDAV folder and a passphrase in **Settings / General / Sync**. Pages and files are encrypted on the device before the upload. The server sees when something changed, how many files there are and how large they are, but no content.

The same passphrase is needed on every device. It cannot be recovered. If you lose it, your pages stay on your devices, and you start again with an empty folder and a new passphrase.

If a page changed on two devices, the newer text wins and the other one is in the history. If it changes while you are writing, Midashi asks which text to keep.

## Import and export

The export is a ZIP with one Markdown file per page, the attached files and `midashi.json` with spaces, types, properties and views. Pages in the trash and the history are not part of it. Reading it back brings all the rest. Pages that already exist are skipped.

Other ZIPs and single `.md` files work too. Links between the files, `[[Wiki links]]` and attached files are taken over, folders are not. The pages land in the open space.

## MCP server

`midashi-mcp` lets Claude and other AI assistants search, read, create and change pages, types, views, spaces, navigation and files. They can move pages to the trash, but pages, types, properties and spaces are only deleted for good in the app. **Settings / General / MCP server** shows the path and can limit access to reading. On macOS:

```bash
claude mcp add midashi -- /Applications/Midashi.app/Contents/MacOS/midashi-mcp
```

## Development

```bash
npm install
npm run midashi
```

More in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Copyright (c) 2027 Jannik Menzel. Licensed under [AGPL-3.0](../../LICENSE).
