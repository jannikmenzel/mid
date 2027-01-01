# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Sync can be disconnected in the settings

### Changed

- Suggestions for tags and document types look like the other lists of the app

## [1.3.0] - 2026-12-29

### Changed

- Sync between devices also runs shortly after changes and when you return to the app. Notifications no longer cause a sync conflict
- Sync is encrypted, the server can no longer read your data. Set the same passphrase on every device in the sync settings
- If the server holds an older state than before, for example from a backup, sync asks which version to keep
- The window opens with the size and in the place it had last

### Fixed

- Escape closes only the search, not the window below it
- A quantity, price or rate that is no number is pointed out instead of saved as 0, pressing save twice no longer creates two invoices, and the overview shows errors while loading
- Invoices: the recipient stays after its customer was deleted, opening the PDF of a paid or canceled invoice no longer saves it, a later due date clears the overdue status, and duplicates use the payment terms of the customer
- PDFs: straight quotes, lines starting with a bracket or star, quantities with more than two decimals, surcharges and negative invoices are printed correctly
- Time tracking: removed line items leave their time unbilled, an entry moved to another project takes its rate, and open amounts match the invoice to the cent
- MCP server: protected customer data and issued invoices can no longer be reached with unusual arguments, and hidden names are not written back into records
- The app stays responsive while PDFs are created
- Receipt recognition no longer takes a due date for the total
- The vault shows all documents instead of the newest 500, the ledger search ignores technical fields, and the ledger CSV treats formulas as text
- The note on the 5/6 rule counts a renamed customer once
- Changes are also synced when you quit during a running sync, different data with the same version on the server is noticed, and resetting all data waits for a running sync
- The menu bar on the Mac follows the language
- A new invoice from tracked time keeps a changed due date and currency when the data reloads

## [1.2.1] - 2026-12-16

### Changed

- Retention periods: invoices and expenses now follow the period for receipts (8 years), tax documents and records have their own (10 years)
- The update window keeps the same size, no matter how long the release notes are

## [1.2.0] - 2026-12-16

### Added

- Retention periods: documents, invoices, expenses and customers are marked once their statutory period has ended and may be deleted under the GDPR. Periods can be changed in the settings
- Business expenses from Midas: bookings and accounts marked as business there become expenses automatically, business contracts become recurring expenses. Business payments received there mark open invoices as paid when they name the invoice number or match amount and customer, invoices already paid are linked by their number. Switch it on under Settings → Data

## [1.1.2] - 2026-12-15

### Changed

- Customers are sorted by customer number, newest first
- Line items in the invoice editor size their columns to the content and wrap long descriptions instead of cutting them off. The § 19 UStG hint below the items is gone

## [1.1.1] - 2026-12-10

### Security

- Sync only works over https, plain http only inside the home network. Changing the server asks for the password again
- Over MCP, assistants only read documents outside hidden folders and only save exports as new files of the matching type

## [1.1.0] - 2026-12-10

### Added

- Update notes open in their own window
- Income has categories. Existing invoices start in "Services", and the category can be changed on paid invoices too

### Changed

- Invoices, income & expenses, customers, time tracking, Vault and reports share one calmer layout: one key figure at the top, tabs below it and a grouped list instead of tables. Details open with a click
- Less used actions like products, receipt upload, categories and export moved into buttons and the "More" menu
- Settings, sheets and dialogs are more compact, with shorter texts. The customer sheet groups its fields and folds contacts and billing details away. The customer number moved from the sheet into the list
- Invoices open full screen as a sheet of paper in front of the sky, laid out like the PDF. Fields are edited right on the page, while category, internal note, the customer's open amount, billed time and history sit next to it. Paid and canceled invoices get a stamp
- Deleting asks "Sure?" on the button itself instead of in a system dialog, like in Midas

### Fixed

- The activity panel no longer scrolls sideways

## [1.0.0] - 2026-12-06

### Changed

- The first start walks through company details, tax and a few settings step by step, like Midas
- Theme in the settings is chosen with previews instead of a list
- Pages show their last data right away and update after changes and syncs without reloading the window
- Updates come from mid.jannikmenzel.me, the source code is now part of the Mid repository
- Recurring expenses use the same intervals as Midas. Over MCP the frequencies are now called `monthly`, `half_yearly` and `yearly` instead of `monthly_date`, `semi_annual` and `annual`. Existing series are moved on the next start
- Language, update check and onboarding are stored like in the other Mid apps and are moved on the next start
- A custom interval of a recurring expense is at most 3660 days

## [0.3.0] - 2026-12-01

### Added

- Sync between devices through a WebDAV folder, for example on a NAS, under Settings / Data / Sync. The database and all files travel together, user name and password are kept in the secure storage of the system, and a conflict asks which version to keep

### Changed

- The data folder is now called `app.midnight`. The old folder `app.midnight.desktop` is moved on the next start
- Multi-line text fields grow with their content

## [0.2.2] - 2026-11-27

### Changed

- The cashflow chart shows only income and expenses. The profit is still shown in the tooltip
- New colours for the sky in the light theme

## [0.2.1] - 2026-11-18

### Added

- Recurring expenses can be edited: name, description, amount, category, deductible share, note, frequency, end and the date of the next booking. Changes apply to later bookings, booked expenses and the counter stay
- The date of the second booking can be chosen when setting up a recurring expense
- A short tour through the app. It starts on first launch, can be skipped and opens again with the question mark in the top bar or from the command palette

### Changed

- The description in the list of recurring expenses gets all the remaining width

## [0.2.0] - 2026-11-12

### Added

- The app lock can be opened with Touch ID on Macs that have it. The PIN still works as a fallback
- Releases for Windows (installer) and Linux (AppImage and .deb). The menu bar timer and Touch ID stay macOS only
- Starting Midnight again brings the open window to the front instead of running a second copy

## [0.1.8] - 2026-11-06

### Added

- Amounts and customer names can be hidden with the eye on the overview, ⇧⌘H or the command palette, for example while sharing the screen
- App lock with a 5-digit PIN, asked at start and when the window opens again from the menu bar
- MCP access can be limited to reading, and customer data can be kept away from AI assistants

### Changed

- The address columns on invoices adjust their widths, so long entries like order numbers only wrap when there is no room. Existing installs get this by resetting invoice.tex under Settings → LaTeX

### Fixed

- A running project no longer shows its last tracked day as the end, and reopening a completed project brings back the planned dates
- A completed project ends with its last billed position, or its last tracked day if nothing was billed
- The weekly limit shows hours and minutes like all other times, e.g. 12:30 of 12:30 h

## [0.1.7] - 2026-10-31

### Changed

- The MCP server rejects updates with missing fields instead of clearing them
- The MCP server only changes or deletes draft invoices
- MCP tools state correctly whether they can overwrite data, and their results are more compact

## [0.1.6] - 2026-10-31

### Changed

- Grainy cloud gradient at the top of the window, the top bar sits directly on it and the sidebar is a glass panel
- Buttons, fields, menus, dialogs and the active navigation item share the depth of the cards
- Bars and progress meters are grainy and use a new palette taken from the sky, the default category colours moved to it too
- The cash flow chart on the overview now has grainy columns and a profit curve
- The install window of the DMG uses the new sky

## [0.1.5] - 2026-10-30

### Added

- Full-screen moment for updates, while installing and after the restart

### Changed

- The window controls now sit inside the app, without an extra title bar
- The top bar spans the whole window with the search in the center, the logo and name in the sidebar are gone
- Overview, reports, ledger, search and forecast count expenses with their deductible share

## [0.1.4] - 2026-10-30

### Added

- Export for tax return: one ZIP per year with EÜR summary, income and expense lists as CSV, all invoice PDFs and receipts
- Deductible share per expense: each expense stores its own percentage, business meals suggest the value from the settings

### Changed

- Calmer, more refined interface: cards with depth, screens and overlays fade, amounts count up, and tax export, time tracking export, issuing an invoice and receiving a payment get a full-screen moment

### Fixed

- Marking an invoice as sent now saves pending edits first instead of discarding them

## [0.1.3] - 2026-10-21

### Added

- Update notifications: Midnight checks GitHub Releases at startup and every six hours and shows what is new in the notifications, from where the update is installed with one click

## [0.1.2] - 2026-10-18

### Added

- The calendar in time tracking can be switched to a list view showing all entries of the month as a table, grouped by day

### Changed

- The forecast in reports is restructured: the expected tax payment with the monthly amount to set aside at the top, followed by two cards that show how the profit and the tax payment come about, and one table for expected income and recurring expenses

## [0.1.1] - 2026-10-15

### Added

- E-invoices according to the German standard: invoice PDFs are ZUGFeRD/Factur-X hybrids (PDF/A-3 with embedded EN 16931 XML), and invoices can be saved as XRechnung 3.0 XML
- Leitweg-ID for public-sector customers
- Service periods from line items, VAT exemption reasons and reverse charge notes in invoices
- CI validates sample e-invoices with the KoSIT validator (XRechnung) and Mustang/veraPDF (ZUGFeRD)

### Changed

- The company address is entered as street, postcode, town and country instead of free text
- Countries are ISO 3166 codes chosen from a list
- Units are UN/ECE codes chosen from a list
- If an invoice lacks data for the e-invoice, the PDF is still created without it and a warning is shown
- Template previews in the settings use sample data (Max Mustermann as sender, an example customer) instead of real invoices and company details
- The home office allowance in the tax return is counted automatically from the days with tracked time, and each day can be excluded in time tracking
- E-invoices with 0 % VAT need a known reason (small business, reverse charge, service abroad)
- XRechnung needs a Leitweg-ID or an order number as buyer reference

## [0.1.0] - 2026-10-11

### First public release.

- Income and expenses with receipts, PDF receipt extraction and CSV export
- Invoices with number sequences, VAT, discounts, the small business scheme (§ 19 UStG) and PDF export via LaTeX
- Customers, time tracking with timer, budgets and fixed prices, timesheet export
- Document vault with full-text search
- Reports, three-month forecast and an annual income tax estimate
- Menu bar timer, notifications and background jobs
- English and German interface
- `midnight-mcp` server exposing the app's features as MCP tools

[Unreleased]: https://github.com/jannikmenzel/mid/compare/midnight-v0.3.0...HEAD
[0.3.0]: https://github.com/jannikmenzel/midnight/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/jannikmenzel/midnight/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/jannikmenzel/midnight/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/jannikmenzel/midnight/compare/v0.1.8...v0.2.0
[0.1.8]: https://github.com/jannikmenzel/midnight/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/jannikmenzel/midnight/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/jannikmenzel/midnight/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/jannikmenzel/midnight/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/jannikmenzel/midnight/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/jannikmenzel/midnight/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/jannikmenzel/midnight/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/jannikmenzel/midnight/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/jannikmenzel/midnight/releases/tag/v0.1.0
