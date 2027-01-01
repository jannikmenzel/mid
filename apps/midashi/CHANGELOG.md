# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Sync can be disconnected in the settings

### Changed

- The history of a page shows the day and time of each version

### Fixed

- The calendar of a date in a table no longer closes right after opening when the column is narrow or cut off
- Diagrams have their own colors in the light theme too
- The sidebar keeps its width when it scrolls

## [0.2.0] - 2026-12-31

### Added

- Midashi for Android
- Key figures: a view can be a tile with one large value, calculated with a formula over its pages, with a line below and a bar for percent
- Subrows: a table can show pages below the page they belong to, for example the parts of a course. Totals only count the main rows
- Tables remember which groups and subrows are open
- AI assistants can build whole spaces: types with properties, views, databases in pages, navigation and files

### Changed

- On narrow screens the page title has its own line, and the buttons below the properties fit
- The table of contents opens below the page title instead of in a popup. The contents block is gone
- Formulas suggest columns and functions while you type

## [0.1.0] - 2026-12-29

The first release of Midashi, for macOS, Windows and Linux.

### Added

- Spaces with their own pages, types, home page and a navigation you arrange yourself
- Pages with a block editor: slash menu, checklists, tables, callouts, toggles, images and files. The handle beside a block moves it or changes its kind. Texts are stored as Markdown. Pages and tables can be shown in full width or narrower
- Formulas in LaTeX, Mermaid diagrams, code in color, columns side by side and pictures in any width
- The search also finds text on the open page and jumps to it, and long pages have a table of contents, which can also stand in the page as a block
- Databases inside pages, shown as table, board, list, calendar, gallery, timeline or chart with filters, sorting and groups. Cells are edited in the table, and Tidy up fits the columns of a table to their content
- Sum, average and other calculations below the columns of databases and simple tables, or own formulas such as SUM([Credits])
- Types with properties, relations, files and templates. The properties of a page are in a side panel, empty ones folded away
- Icons in eight colors for pages, types and spaces
- Links between pages with backlinks, search in titles and texts. Hidden pages stay out of both and only show up in databases
- Pages can be duplicated together with their databases
- History of earlier texts and a trash
- A right click on pages, navigation entries, types and rows, cards or columns of a database opens their menu
- Encrypted sync over WebDAV, files included. If a page changed elsewhere, Midashi asks which text to keep
- Import and export of Markdown, alone or as a ZIP with files
- MCP server for AI assistants, app lock, light and dark theme, English and German
