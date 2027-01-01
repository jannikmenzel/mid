# Changelog

## 2027-01-01

- `mid-core`: `Hooks` has `before_sync` and `after_sync` for apps with data outside the database. `path` of `SyncFile` names a file that is not in the `files` folder
- `mid-core`: `leave` waits before closing until the app has saved what is open. It moved here from Midashi, like `useBeforeLeave`, `useAttempt`, `PopList`, `useContextMenu` and the Mermaid diagrams in `@mid/ui`
- `mid-core`, `@mid/ui`: The sync can be disconnected in its card. An empty address forgets the password and the passphrase
- `@mid/ui`: `SuggestInput` offers texts while typing and replaces `<datalist>`. It shares `useSuggestions` with `TagInput` and `AutocompleteInput`
- `@mid/ui`: `Contents`, `Versions`, `TitleInput` and `guardDrops` moved here from Midashi and Midmark, `ColorPicker`, `FoldRow`, `MonthSteps` and `shiftMonth` from Midas, Midnight and Midashi. `WarnNote` is a warning with buttons
- `@mid/ui`: `Meter` without a `label` is decoration, `aheadTone` colors the part ahead
- `@mid/ui`: `Tabs` takes `onClose` for tabs that can be closed one by one
- `@mid/ui`: `AppShell` takes a `side` for a second sidebar on the right. With `resizable` both can be dragged wider, `lead` goes in front of the search, `trail` behind it. `useHistorySteps` and `stepHistory` go back and forward
- `@mid/ui`: The colors `ember`, `violet` and `teal` are tokens of the kit. Diagrams also read colors that the build shortened

## 2026-12-31

- `@mid/ui`: Floating panels such as the calendar of `DateInput` only close on scrolling when their field moves

## 2026-12-29

- `mid-core`: The SQL function `fold` compares text without case, umlauts included
- `mid-core`: The MCP server rejects lists where a record is expected, they went around the rules of the apps
- `@mid/ui`: `useRemembered` keeps a choice on the device, `daysBetween` counts days and `smoothSpread` gives the spread for `smoothValues`
- `@mid/ui`: Escape in the command palette closes only the palette, `Facts` and `isDesktop` are gone
- `@mid/ui`: `TrendLine` is the trend chart of Midas and Midori, `TrendArea` its line with the gradient
- `@mid/ui`: `Tabs` takes a `lead` in front of the tabs

## 2026-12-28

- `mid-core`: Every sync is encrypted, `encrypted` of `SyncKind::Records` is gone. The manifest is encrypted too. The first sync with a passphrase overwrites unencrypted data from an older version. An older version on the server is a conflict
- `@mid/ui`: `SyncCard` always has the passphrase field and syncs after it was entered
- `@mid/ui`: `smoothValues` moved here from Midori
- `mid-core`: The main window opens with the size and position it had last
- `mid-core`: Sync notices other data with the same version on the server. Cmd+Q and a sync that is still running no longer skip the sync before quitting, and quitting no longer hashes the data on the main thread. `sync::pause` holds back the sync during a reset
- `mid-core`: A password the system refused to store is reported again on the next try, monthly dates far in the past no longer skip a month, `parse_fixed` reads "0,125" as a decimal, and the macOS menu follows the language. `schedule::KEYS` and `Frequency::interval_days` are gone
- `@mid/ui`: `mid-render-sky` no longer takes `bands`

## 2026-12-27

- `@mid/ui`: `AppShell` takes `nav` for an own navigation above the fixed entries. `DateInput` takes `onClose`. `text` of `OnboardingScreen` is optional
- `@mid/ui`: `keepInEntry` and `keptInEntry` store values with a history step. With `deep`, opening the page that is already open adds no step
- `@mid/ui`: `Disclosure` moved here from Midnight, with `row` for lists
- `@mid/ui`: `ListRow` takes `onContextMenu`, `show` of `useFloatingPanel` takes a point to open at
- `@mid/ui`: `IconButton` takes `size` and `active` and has a translucent background on hover, like all icon buttons in the kit. A test rejects icons with a solid one
- `@mid/ui`: Small menus stay above blurred surfaces in WebKit, and the question of `DeleteButton` is left aligned

## 2026-12-26

- `mid-core`: `SyncKind::Records` has `files` for files next to the database and `encrypted` for a snapshot and files the server cannot read. `SyncKind::records(TABLES)` is the form without both. `SyncKind` no longer implements `PartialEq`, compare it with `matches!`
- `@mid/ui`: `SyncCard` asks for the passphrase of an encrypted sync. `useRoutes` takes `deep` for apps whose pages link to each other

## 2026-12-23

- `mid-core`: `SyncKind::Database` and `SyncKind::Archive` take `untracked`, data that is synced but does not cause a conflict. A change made in the app during a download is kept. `@mid/ui`: `useAutoSync` also syncs after changes, with an adjustable delay, and when the app comes back
- `@mid/ui`: `mid-render-sky` takes `bands` for a sky with several colors side by side

## 2026-12-22

- `mid-core`: `download::copy_checked` writes a download and checks its SHA-256, taken from the updater
- `mid-core`: new sync kind `SyncKind::Records` merges listed tables record by record after checking them, with `records::stamp`, `records::tombstone` and one backup a day. All sync kinds reject invalid file names in `manifest.json`. `@mid/ui` also reloads the data after a failed sync and exports `afterRunningSync`
- `@mid/ui`: `CommandPalette` takes `mask={false}` and `useAppShortcuts` takes `{ mask: false }` for apps that do not hide amounts
- `@mid/ui`: `YGrid` takes `format` for labels that are not money
- `@mid/ui`: `Stat`, `StatRow`, `RangeBar` and `StackBar` moved here from Midas. `StackBar` takes `minWidth` for the columns and `average` per part to show the usual share next to it
- `@mid/ui`: `DateInput` takes `label` and then shows as plain text that opens the calendar. `SyncCard` shows one button, Save after a change and otherwise Sync now
- `@mid/ui`: `ChartTip` places a chart tooltip next to the hovered value, taken from `CashflowChart`
- `@mid/ui`: `--safe-top` and `--safe-bottom` moved to `tokens.css`, so the sky shows on the website again

## 2026-12-20

- `@mid/ui`: safe areas go through `--safe-top` and `--safe-bottom`. `trackInsets()` fills them on Android from the `MidAndroid.insets()` bridge, when the WebView reports no insets
- `@mid/ui`: `DeleteButton` takes `className`
- `@mid/ui`: bottom sheets on phones end below the search bar, so it stays visible
- `@mid/ui`: `CommandPalette` takes `onSubmit`, which gets the query on Enter, and `AppShell` shows `searchQuery` in its search bar. On macOS the full-screen search leaves room for the window buttons
- `@mid/ui`: `Card` takes `glass`. The release notes in the update dialog use it
- `@mid/ui`: on macOS the onboarding language switch leaves room for the window buttons in narrow windows

## 2026-12-18

- `mid-core`: `util::fold` treats umlauts and their spellings alike, `ä`, `ae` and `a` all become `a`
- `@mid/ui`: `SyncStatusDock` shows its notices inside the `AppShell` sidebar above `railFooter` instead of floating over it

## 2026-12-16

- `@mid/ui`: `Toggle` takes `disabled`
- `@mid/ui`: `UpdateDialog` always has its full height, also with short release notes, which are centered vertically on desktop
- `@mid/ui`: `Sheet` takes `pinned`, a note that stays at the bottom above the buttons

## 2026-12-10

- Website: questions and answers on each app page, clearer titles and descriptions for search, structured data, `sitemap.xml`, `robots.txt` and `llms.txt`. The 404 page shows only one language, centered on the sky
- `mid-core`: sync only accepts https addresses, plain http only inside the home network. A new server needs the password again
- `mid-core`: `util::safe_url` and `util::origin` check addresses before credentials are sent there
- `@mid/ui`: the content of a `Sheet` no longer shifts when its scrollbar appears or disappears
- `@mid/ui`: on Android the content of `AppShell` stretches at the start and end of the page and springs back. `IS_ANDROID` is new

## 2026-12-09

- `@mid/ui`: `CardSearch` is the search row at the top of a card. It moved over from the Midas settings
- `@mid/ui`: `ActionMenu` takes `size="md"` to match the buttons next to it and opens right below its button, also on touch
- `@mid/ui`: `ListGroup` and `ListRow` are the grouped list with a header and clickable rows. They moved over from the Midas contracts. `lead` puts something over both lines in front of a row, like the customer number
- `@mid/ui`: `TABLE_HEAD` styles the header row of tables and grid lists the same way in both apps
- `@mid/ui`: `Meta` and `Sep` separate details with a thin line instead of a dot. They moved over from Midas
- `@mid/ui`: `UpdateDialog` shows the release notes and installs the update. It replaces `UpdateNotes`. Its only button sits under the version, Escape or a click outside closes it
- `@mid/ui`: `BottomSheet` takes a `label` for screen readers when it has no title
- `@mid/ui`: the footer of a bottom sheet keeps 0.75rem above the safe area instead of sitting right on it

## 2026-12-08

- `@mid/ui`: the language switch in the onboarding spans the full width on phones
- `@mid/ui`: `Toggle` always shows its hint, `desktopHint` is gone. The biometrics switch in the app lock card says "Unlock with biometrics" outside macOS and explains itself. The hints for the PIN and for updates are shorter

## 2026-12-07

- `mid-core`: Android apps download and install updates themselves, checked against the `sha256` in `latest.json`

## 2026-12-06

- `mid-core`: backups made within the same millisecond no longer overwrite each other
- Website at mid.jannikmenzel.me in `site/`, in German and English, with feature and download pages for both apps
- `@mid/ui`: `tokens.css` holds the tokens on their own, for pages outside the apps

## 2026-12-05

First version of the shared core, the UI kit and the app template, as shipped with Midas 1.0.0 and Midnight 1.0.0.

- `mid-core`: SQLite with migrations and backups, settings, i18n, secrets in the system keychain (in memory for tests with `memory-secrets`), app lock with PIN and biometrics, WebDAV sync, updater and the Tauri setup for desktop and Android
- `mid-core`: `commands!` declares Tauri commands and MCP tools in one place, with access levels, a read-only mode and hooks for app-specific rules
- `@mid/ui`: design tokens, light and dark theme with sky and grain, fields, overlays, charts, figures, command palette, lock screen, onboarding and cards for settings, updates, sync and MCP
- `@mid/ui`: the Vite plugin `midUi()` and `mid-render-sky` for the sky images
- Template app with onboarding, settings, an empty home page, an MCP binary and the Android project
- Midas and Midnight live in `apps/` with their history. Each app has its own release tags, updates come from `mid.jannikmenzel.me`
- `mid-core`: shared recurring schedules in `schedule`, date and number parsers in `util`, `db::reset` to wipe all data, `FullWrite` rules and app-specific MCP access options, an optional quit hook for apps that keep running in the background
- `@mid/ui`: `useAppSettings`, `useAppLock`, `useAppShortcuts`, `useRoutes`, `useSplash` and `LoadError` for the start of an app, `FREQUENCIES` and `nextDue` for schedules. `AppShell` marks its parts for a tour and can be made inert. The theme follows changes in other windows
- `@mid/ui`: `OnboardingDone` ends the first start and `FIGURE` and `FIGURE_LG` size large numbers
- Tooling: `scripts/new-app.mjs`, Git hooks, CI, release workflow that adds the APK link to `latest.json` and license notices
