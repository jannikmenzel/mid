<div align="center">

<img src="src-tauri/icons/icon.png" alt="Midmark" width="112" />

# Midmark

**Markdown notes in your own folder.**

[![CI](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml/badge.svg)](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midmark-v*)](https://github.com/jannikmenzel/mid/releases?q=midmark&expanded=true) [![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](../../LICENSE) [![Platform: macOS, Windows, Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey.svg)](#installation) [![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jannikmenzel)

</div>

Midmark reads and writes the `.md` files in a folder you choose. It understands the syntax of Obsidian, so an existing vault opens as it is. It is the plain-file sibling of [Midashi](../midashi).

<img src="docs/screenshots/overview.webp" alt="Midmark with the folder tree, four open tabs, a note with formulas and the sidebar with version control" />

## Features

| Area | What it covers |
| --- | --- |
| Files | A folder with `.md` files, pictures and PDFs. Nothing is converted, other editors can open the same files at the same time |
| Editor | Markdown that looks finished while you write. The characters appear where the cursor is. Long paragraphs are justified and hyphenated. Reading view and plain Markdown are in the menu next to the title |
| Blocks | Tables edited cell by cell, callouts, tasks, checkboxes inside a line (`[ ] a`), options of which one counts (`[ ] a \| [x] b`), code in color, LaTeX formulas, Mermaid and TikZ diagrams |
| Formulas | Suggestions while typing: `al` becomes `\alpha`, `gt` becomes `\gt`, `a/b` a fraction, `\begin{` a whole block. Enter takes them, Esc closes them. Enter and Tab add rows and columns in a matrix, `align` or `cases`. The short forms are under **Settings / LaTeX** |
| Exercises | `> [!exercise]` sets off a task. Lines that start with `a)`, `b)` and so on become its parts, and the answers below get the same letters up to the next heading of the same level |
| Links | `[[` links a note and suggests names. Renaming or moving a note updates the links to it. Every note shows what links to it |
| Embeds | Other notes or a single section, pictures, sound, video and PDFs with `![[...]]` |
| Tags | `#tag` and nested `#tag/part`, at least two characters and a letter first, also from the properties at the top of a note. All of them are in the sidebar. Right-click a folder to give it a tag, then the notes with the tag move there |
| Formatting | One click lines up tables, evens out lists and headings, puts embeds below each other and sets the empty lines between all of them. The words stay the same. The search bar also formats a folder or all notes at once |
| Templates | Notes from a folder, for a new note or into the open one, with `{{title}}`, `{{date}}` and `{{time}}`. Below its name a template has the title of its new notes, for example `{{date}}` |
| Search | Titles and texts of all notes with ⌘K / Ctrl+K, the open note first |
| History | Up to 50 earlier texts per note, also of changes made by other programs |
| Version control | If the folder is a Git repository: stage, compare and discard changes, commit, pull and push. Needs Git on your computer |
| Other | Tabs, back and forward between notes, app lock, encrypted sync over WebDAV, MCP server, light and dark theme, English and German |

## Screenshots

| | |
| --- | --- |
| ![Code and diagrams](docs/screenshots/editor.webp) | ![Formulas](docs/screenshots/formulas.webp) |
| **Code and diagrams** - written as Markdown | **Formulas** - suggestions while typing, the result right below |
| ![Slides](docs/screenshots/slides.webp) | ![Search](docs/screenshots/search.webp) |
| **Slides** - a PDF inside a note | **Search** - the open note first, then all others |

All screenshots show fictional demo data.

## Installation

All downloads are on [Releases](https://github.com/jannikmenzel/mid/releases?q=midmark&expanded=true).

- **macOS:** open the `.dmg` for Apple Silicon (`aarch64`) or Intel (`x64`) and drag Midmark into **Applications**. The app is not notarized, so allow it once under **System Settings / Privacy & Security / Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/Midmark.app`.
- **Windows:** run the `x64-setup.exe` or the `.msi`. The installer is not signed, so click **More info / Run anyway** if SmartScreen warns.
- **Linux:** make the `.AppImage` executable with `chmod +x`, or install the `.deb` with `sudo apt install ./Midmark_*_amd64.deb`.

Midmark offers new versions by itself. This can be turned off in **Settings / General / Updates**.

## Coming from Obsidian

Open the vault with **Open vault**. Midmark leaves `.obsidian` and all other hidden folders alone, so Obsidian keeps working next to it.

The rules of the plugin Auto Note Mover are taken over as folder tags.

Not supported are plugins, Canvas, Bases, Dataview and the graph. Blocks of other plugins are shown as code. TikZ is drawn without a LaTeX installation, with the libraries that come with Midmark, `circuitikz`, `pgfplots`, `tikz-cd` and `chemfig` among them.

## Data

The notes stay in your folder. Midmark keeps the search index, the history and the settings in its own database:

| System | Folder |
| --- | --- |
| macOS | `~/Library/Application Support/app.midmark/` |
| Windows | `%APPDATA%\app.midmark\` |
| Linux | `~/.local/share/app.midmark/` |

Deleted notes go to the trash of the system. Pictures from the web are not loaded.

## Sync

Sync is off until you enter a WebDAV folder and a passphrase in **Settings / General / Sync**. Notes and files are encrypted on the device before the upload. The server sees when something changed, how many files there are and how large they are, but no content.

The same passphrase is needed on every device. It cannot be recovered. If you lose it, your notes stay on your devices, and you start again with an empty folder and a new passphrase.

If a note changed on two devices, the newer text wins and the other one is in the history. If many files are missing at once, for example because a drive is not connected, Midmark asks before it deletes them elsewhere.

Every folder needs its own WebDAV folder, otherwise the notes of both end up together. Use only one sync for a folder. If it is already in iCloud, Dropbox or Syncthing, leave the sync of Midmark off.

## MCP server

`midmark-mcp` lets Claude and other AI assistants search, read, create and change notes. **Settings / General / MCP server** shows the path and can limit access to reading. On macOS:

```bash
claude mcp add midmark -- /Applications/Midmark.app/Contents/MacOS/midmark-mcp
```

## Development

```bash
npm install
npm run midmark
```

More in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Copyright (c) 2027 Jannik Menzel. Licensed under [AGPL-3.0](../../LICENSE).
