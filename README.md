<div align="center">

<img src="docs/hero.webp" alt="Mid in large letters, continued by the endings of Midas, Midnight, Midori, Midashi and Midmark, next to the stacked windows of the five apps" />

# Mid

**Personal finance, freelance bookkeeping, health and notes. Local, private, on your own devices.**

[![CI](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml/badge.svg)](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml) [![Midas](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midas-v*&label=Midas)](https://github.com/jannikmenzel/mid/releases?q=midas&expanded=true) [![Midnight](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midnight-v*&label=Midnight)](https://github.com/jannikmenzel/mid/releases?q=midnight&expanded=true) [![Midori](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midori-v*&label=Midori)](https://github.com/jannikmenzel/mid/releases?q=midori&expanded=true) [![Midashi](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midashi-v*&label=Midashi)](https://github.com/jannikmenzel/mid/releases?q=midashi&expanded=true) [![Midmark](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midmark-v*&label=Midmark)](https://github.com/jannikmenzel/mid/releases?q=midmark&expanded=true) [![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE) [![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jannikmenzel)
<br />
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB.svg?logo=tauri&logoColor=white)](https://tauri.app) [![Rust](https://img.shields.io/badge/Rust-1.95-000000.svg?logo=rust)](https://www.rust-lang.org) [![React 18](https://img.shields.io/badge/React-18-61DAFB.svg?logo=react&logoColor=black)](https://react.dev) [![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4.svg?logo=tailwindcss&logoColor=white)](https://tailwindcss.com) [![SQLite](https://img.shields.io/badge/SQLite-local-003B57.svg?logo=sqlite&logoColor=white)](https://www.sqlite.org) [![MCP](https://img.shields.io/badge/MCP-server-8A2BE2.svg)](#mcp-servers)

</div>

Five apps for your money, your health and your notes, without a cloud account. **Midas** keeps track of accounts, spending, contracts and investments. **Midnight** handles invoices, expenses, time tracking and the tax estimate for freelancers in Germany. **Midori** is a diary for nutrition, fitness and sleep. **Midashi** connects notes, tasks and projects as linked pages. **Midmark** opens a folder of Markdown files. All of them keep your data on your devices, sync through your own WebDAV folder if you want, and let Claude and other AI assistants work with it through an MCP server.

## <img src="apps/midas/src-tauri/icons/icon.png" alt="" width="32" align="top" /> Midas

**Local personal finance for phone and desktop.**

<img src="apps/midas/docs/screenshots/overview.webp" alt="Midas overview with net worth, income and spending this month, cash flow chart, spending by category and upcoming contract payments" />

| Area | What it covers |
| --- | --- |
| Overview | Net worth, this month's income and spending, cash flow, upcoming contract payments |
| Statistics | Monthly averages, savings rate, spending and income by category, biggest payees |
| Transactions | All accounts in one list with search, filters, transfers and bulk edits |
| Bank sync | Bookings and balances from German banks over FinTS |
| Import | CSV from banks, PayPal and brokers with column detection, duplicate check and backup |
| Sorting | Categories, rules and review cards. Every decision becomes a visible rule |
| Contracts | Fixed costs and regular income, notice periods, price changes, detected from bookings |
| Wealth | Net worth history, emergency fund, depot with gains and dividends, brokerage return against an index or inflation |

| | |
| --- | --- |
| ![Transactions](apps/midas/docs/screenshots/transactions.webp) | ![Import](apps/midas/docs/screenshots/import.webp) |
| **Transactions** - all accounts in one list, sorted by category | **Import** - a bank CSV with categories assigned and duplicates recognised |
| ![Contracts](apps/midas/docs/screenshots/contracts.webp) | ![Wealth](apps/midas/docs/screenshots/wealth.webp) |
| **Contracts** - fixed costs, regular income and detected recurring payments | **Wealth** - net worth history and depot positions with gains |

Importing, bank sync and the data folder are described in the [Midas README](apps/midas/README.md).

## <img src="apps/midnight/src-tauri/icons/app-icon.png" alt="" width="32" align="top" /> Midnight

**Local bookkeeping for freelancers in Germany.**

<img src="apps/midnight/docs/screenshots/overview.webp" alt="Midnight overview with income, expenses, cash flow chart, tax forecast and outstanding invoices" />

| Area | What it covers |
| --- | --- |
| Overview | Income, expenses, profit and open items for the selected period, unbilled time |
| Income & expenses | Paid invoices as income, expenses with receipts, extracting name, amount and date from PDF receipts, CSV export |
| Invoices | Number sequences, line items, VAT and discounts, small business scheme under § 19 UStG, PDF export via LaTeX, e-invoices (ZUGFeRD/Factur-X EN 16931 and XRechnung 3.0), saved products |
| Customers | Customer and order numbers, revenue and tracked time per customer, archive |
| Time tracking | Projects with hourly rate, budget or fixed price, timer, manual entries, billing unbilled time as a draft invoice, timesheet export |
| Vault | Document storage with document type, customer and tags, full-text search in PDF text |
| Reports | Monthly trend, margin, categories, forecast for the next three months |
| Tax | Annual income tax estimate, hints on deadlines and limits, ZIP export with profit statement, lists, invoices and receipts |

| | |
| --- | --- |
| ![Invoices](apps/midnight/docs/screenshots/invoices.webp) | ![Invoice editor](apps/midnight/docs/screenshots/invoice-editor.webp) |
| **Invoices** - status totals and all invoices at a glance | **Invoice editor** - line items from tracked time, VAT and totals |
| ![Time tracking](apps/midnight/docs/screenshots/time-tracking.webp) | ![Tax forecast](apps/midnight/docs/screenshots/tax-forecast.webp) |
| **Time tracking** - running timer, weekly limit and project budgets | **Tax forecast** - expected payment, what to set aside and income until year end |

LaTeX setup, the data folder and sync are described in the [Midnight README](apps/midnight/README.md).

## <img src="apps/midori/src-tauri/icons/icon.png" alt="" width="32" align="top" /> Midori

**Nutrition, fitness and sleep in one local app for phone and desktop.**

<img src="apps/midori/docs/screenshots/overview.webp" alt="Midori today page with calories and macros against the targets, health over the last month and the week in review" />

| Area | What it covers |
| --- | --- |
| Today | Calories and macros against your targets, water, steps and weight of a day, health over time |
| Diary | 7140 foods from the German food database BLS, logging several at once |
| Own foods | Foods with your own values, recipes with servings, favourites |
| Barcodes | Scanning packages on Android or typing the number, offline with about 240,000 products from Germany |
| Nutrients | Vitamins, minerals and more for a day or as an average, against the EU reference intakes |
| Fitness | Steps and active calories from Health Connect on Android, workouts, weight with trend and body fat from there or by hand |
| Sleep | Nights and naps with sleep phases, from Health Connect on Android or by hand |

| | |
| --- | --- |
| ![Diary](apps/midori/docs/screenshots/diary.webp) | ![Nutrients](apps/midori/docs/screenshots/nutrients.webp) |
| **Diary** - calories, what is left of the day and the meals | **Nutrients** - vitamins and minerals next to the reference intakes |
| ![Fitness](apps/midori/docs/screenshots/fitness.webp) | ![Sleep](apps/midori/docs/screenshots/sleep.webp) |
| **Fitness** - steps, active calories and workouts | **Sleep** - duration, times and sleep phases next to your average |

The calorie target, Health Connect, the product database and the data folder are described in the [Midori README](apps/midori/README.md).

## <img src="apps/midashi/src-tauri/icons/icon.png" alt="" width="32" align="top" /> Midashi

**Pages, types and links in one local app for phone and desktop.**

<img src="apps/midashi/docs/screenshots/overview.webp" alt="Midashi home page of a space with its navigation, open tasks in a table and books on shelves" />

| Area | What it covers |
| --- | --- |
| Spaces | Separate areas with their own pages, types and a navigation you arrange yourself |
| Pages | Block editor with checklists, tables, callouts, columns, images, files, code, LaTeX formulas and Mermaid diagrams, stored as Markdown |
| Databases | Inside any page. Rows are pages, cells are edited in place, with sums, averages and own formulas below the columns |
| Links | Links between pages with backlinks, search in all titles and texts |
| Types | Own types with properties, relations, files and templates |
| Views | Table, list, board, calendar, gallery, timeline, chart or key figure with saved filters, sorting, groups and subrows |
| Data | Encrypted sync, history and trash, import and export of Markdown |

| | |
| --- | --- |
| ![Page](apps/midashi/docs/screenshots/page.webp) | ![Formulas and diagrams](apps/midashi/docs/screenshots/editor.webp) |
| **Page** - text, checklist and a database in one place | **Formulas and diagrams** - LaTeX, Mermaid and columns |
| ![Board](apps/midashi/docs/screenshots/board.webp) | ![Timeline](apps/midashi/docs/screenshots/timeline.webp) |
| **Board** - tasks by status | **Timeline** - the same tasks with start and due date |

Sync, the export and the data folder are described in the [Midashi README](apps/midashi/README.md).

## <img src="apps/midmark/src-tauri/icons/icon.png" alt="" width="32" align="top" /> Midmark

**Markdown notes in your own folder.**

<img src="apps/midmark/docs/screenshots/overview.webp" alt="Midmark with the folder tree, four open tabs, a note with formulas and the sidebar with version control" />

| Area | What it covers |
| --- | --- |
| Files | A folder with plain `.md` files, pictures and PDFs. An Obsidian vault opens as it is |
| Editor | Markdown that looks finished while you write, with tables, callouts, tasks, code, Mermaid and TikZ diagrams and embedded PDFs |
| Formulas | LaTeX with suggestions for short forms, commands, fractions and matrices |
| Links and tags | Links that follow when a note is renamed, backlinks, nested tags, folders that collect the notes with their tag |
| Templates | New notes from a template, with the date as title if you want |
| History | Earlier texts of every note and version control with Git |

| | |
| --- | --- |
| ![Code and diagrams](apps/midmark/docs/screenshots/editor.webp) | ![Formulas](apps/midmark/docs/screenshots/formulas.webp) |
| **Code and diagrams** - written as Markdown | **Formulas** - suggestions while typing, the result right below |
| ![Slides](apps/midmark/docs/screenshots/slides.webp) | ![Search](apps/midmark/docs/screenshots/search.webp) |
| **Slides** - a PDF inside a note | **Search** - the open note first, then all others |

Formatting, folder tags and the data folder are described in the [Midmark README](apps/midmark/README.md).

## In all apps

- **App lock** with a PIN, plus Touch ID or the fingerprint on the phone
- **Encrypted sync** between devices through a WebDAV folder you choose, for example on your NAS
- **Search** with ⌘K / Ctrl+K
- **Light and dark theme**, English and German
- **Updates** offered by the app itself, can be turned off

All screenshots show fictional demo data.

## Installation

Downloads are on [Releases](https://github.com/jannikmenzel/mid/releases), filtered for [Midas](https://github.com/jannikmenzel/mid/releases?q=midas&expanded=true), [Midnight](https://github.com/jannikmenzel/mid/releases?q=midnight&expanded=true), [Midori](https://github.com/jannikmenzel/mid/releases?q=midori&expanded=true), [Midashi](https://github.com/jannikmenzel/mid/releases?q=midashi&expanded=true) or [Midmark](https://github.com/jannikmenzel/mid/releases?q=midmark&expanded=true). Older versions are in the former repositories of [Midas](https://github.com/jannikmenzel/midas/releases) and [Midnight](https://github.com/jannikmenzel/midnight/releases).

- **macOS:** open the `.dmg` for Apple Silicon (`aarch64`) or Intel (`x64`) and drag the app into **Applications**. The apps are not notarized, so allow them once under **System Settings / Privacy & Security / Open Anyway**.
- **Windows:** run the `x64-setup.exe`. The installer is not signed, so click **More info / Run anyway** if SmartScreen warns.
- **Linux:** make the `.AppImage` executable with `chmod +x`, or install the `.deb` with `sudo apt install ./<App>_*_amd64.deb`.
- **Android (Midas, Midori, Midashi):** open the `android_aarch64.apk` on the phone and allow installs from your browser or file manager once.

## Privacy

No account, no server, no tracking. Each app keeps its database in its own data folder, for example `~/Library/Application Support/app.midas/` on macOS. Passwords and keys stay in the secure storage of the system.

The apps only go online for:

- **Updates:** a check on `mid.jannikmenzel.me`, the download from GitHub Releases.
- **Sync:** the WebDAV folder you choose, off by default.
- **Midas:** your bank's FinTS server, your own Wealthfolio server, your mailbox for PayPal receipts, prices from Yahoo Finance and inflation from Eurostat. Each is off until you use it.
- **Midori:** the product database for barcodes from GitHub Releases, only when you download it.

What each app stores and where is listed in its README.

## MCP servers

`midas-mcp`, `midnight-mcp`, `midori-mcp` and `midashi-mcp` offer the apps' features as MCP tools for Claude and other AI assistants. They read and write the same database, also while the app is closed. **Settings / General / MCP server** shows the path and can limit access to reading. On macOS:

```bash
claude mcp add midas -- /Applications/Midas.app/Contents/MacOS/midas-mcp
claude mcp add midnight -- /Applications/Midnight.app/Contents/MacOS/midnight-mcp
claude mcp add midori -- /Applications/Midori.app/Contents/MacOS/midori-mcp
claude mcp add midashi -- /Applications/Midashi.app/Contents/MacOS/midashi-mcp
claude mcp add midmark -- /Applications/Midmark.app/Contents/MacOS/midmark-mcp
```

## Development

All apps are built on Mid, a shared Rust core and React kit in the same repository. A fix in the kit reaches every app with their next build.

```sh
npm install
npm run midas
npm run midnight
npm run midori
npm run midashi
npm run midmark
npm run site
```

| Folder | What it holds |
| --- | --- |
| `apps/midas`, `apps/midnight`, `apps/midori`, `apps/midashi`, `apps/midmark` | The apps with their own changelog, migrations and pages |
| `crates/mid-core` | Rust core: SQLite with migrations and backups, Tauri commands and MCP tools from one list, secrets, app lock, WebDAV sync, updater, i18n |
| `packages/mid-ui` | React kit: design tokens, light and dark theme, app shell, fields, dialogs, charts, command palette, lock screen, onboarding |
| `app` | Template for a new app |
| `site` | The website at [mid.jannikmenzel.me](https://mid.jannikmenzel.me), built with Astro |
| `scripts`, `.github` | New app script, license notices, CI and release workflows |

How the parts fit together is in [docs/architecture.md](docs/architecture.md), how to start another app in [docs/new-app.md](docs/new-app.md).

## Sponsor

Midas, Midnight, Midori and Midashi are free and open source. If they help you, a coffee helps keep them going.

<p><a href="https://buymeacoffee.com/jannikmenzel"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="48" /></a></p>

## Contributing

Bug reports, ideas and pull requests are welcome. Branches, commit messages, checks and releases are described in [CONTRIBUTING.md](CONTRIBUTING.md). Please never attach real bank statements, invoices, tax or health data or private notes to issues.

## License

Copyright (c) 2027 Jannik Menzel. Licensed under AGPL-3.0, see `LICENSE`.

- **Interface fonts:** Hedvig Letters Serif and JetBrains Mono, licensed under the [SIL Open Font License 1.1](https://openfontlicense.org).
- **Midnight's invoice fonts:** Inter, Poppins and JetBrains Mono, licensed under the [SIL Open Font License 1.1](https://openfontlicense.org).
- **Postal codes:** Midnight's offline suggestions use data from [GeoNames](https://www.geonames.org/), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Food data:** Midori uses the [Bundeslebensmittelschlüssel 4.0](https://doi.org/10.25826/Data20251217-134202-0) of the Max Rubner-Institut, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), with changes.
- **Product data:** Midori's product database is a changed extract of [Open Food Facts](https://world.openfoodfacts.org), available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
- **Prices:** Midas' optional price update uses public Yahoo Finance endpoints. Midas is not affiliated with Yahoo.
- **Libraries:** the Rust crates and npm packages each app ships are listed with their licenses in `THIRD_PARTY_NOTICES.txt`, bundled with the app.

Midnight was inspired by [Midday](https://github.com/midday-ai/midday). Thanks to the Midday team for sharing their work as open source.
