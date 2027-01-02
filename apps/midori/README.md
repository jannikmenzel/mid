<div align="center">

<img src="src-tauri/icons/icon.png" alt="Midori" width="112" />

# Midori

**Nutrition, fitness and sleep in one local app for phone and desktop.**

[![CI](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml/badge.svg)](https://github.com/jannikmenzel/mid/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/jannikmenzel/mid?include_prereleases&sort=semver&filter=midori-v*)](https://github.com/jannikmenzel/mid/releases?q=midori&expanded=true) [![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](../../LICENSE) [![Platform: macOS, Windows, Linux, Android](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux%20%7C%20Android-lightgrey.svg)](#installation) [![Buy Me a Coffee](https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/jannikmenzel)
<br />
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB.svg?logo=tauri&logoColor=white)](https://tauri.app) [![Rust](https://img.shields.io/badge/Rust-1.95-000000.svg?logo=rust)](https://www.rust-lang.org) [![React 18](https://img.shields.io/badge/React-18-61DAFB.svg?logo=react&logoColor=black)](https://react.dev) [![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![Tailwind CSS 4](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4.svg?logo=tailwindcss&logoColor=white)](https://tailwindcss.com) [![SQLite](https://img.shields.io/badge/SQLite-local-003B57.svg?logo=sqlite&logoColor=white)](https://www.sqlite.org)

</div>

Midori keeps a food diary and shows it next to your weight, steps, workouts and sleep, without a cloud account. It is the health sibling of [Midas](../midas) and [Midnight](../midnight).

<img src="docs/screenshots/overview.webp" alt="Midori today page with calories and macros against the targets, health over the last month and the week in review" />

## Features

| Area | What it covers |
| --- | --- |
| Today | Calories and macros against your targets, water, steps and weight of a day, health over time, what changed most in the last week |
| Diary | 7140 foods from the German food database BLS, search in German and English, usual portions, often eaten foods first, logging several at once |
| Dishes | Recurring meals with servings, logged with one tap, own foods with your own values, favourites |
| Barcodes | Scanning packages on Android or typing the number, offline with about 240,000 products from Germany |
| Nutrients | Vitamins, minerals and more for a day or as an average over up to a year, against the EU reference intakes, with your main sources and foods that would help |
| Diet | Pescetarian, vegetarian or vegan: suggestions leave out what does not fit, scanned products say when they do not and list their allergens |
| Fitness | Steps and active calories from Health Connect, workouts from Health Connect or by hand, weight and body fat from Health Connect or by hand with a trend whose line follows both |
| Sleep | Nights and naps with sleep phases from Health Connect or by hand |
| Targets | Calories from your profile, own targets for macros, water and steps |
| Other | App lock, encrypted sync over WebDAV, MCP server, search, light and dark theme, English and German, Android |

## Screenshots

| | |
| --- | --- |
| ![Diary](docs/screenshots/diary.webp) | ![Nutrients](docs/screenshots/nutrients.webp) |
| **Diary** - calories, what is left of the day and the meals | **Nutrients** - vitamins and minerals next to the reference intakes |
| ![Fitness](docs/screenshots/fitness.webp) | ![Sleep](docs/screenshots/sleep.webp) |
| **Fitness** - steps, active calories and workouts | **Sleep** - duration, times and sleep phases next to your average |

All screenshots show fictional demo data.

## Installation

All downloads are on [Releases](https://github.com/jannikmenzel/mid/releases?q=midori&expanded=true).

- **macOS:** open the `.dmg` for Apple Silicon (`aarch64`) or Intel (`x64`) and drag Midori into **Applications**. The app is not notarized, so allow it once under **System Settings / Privacy & Security / Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/Midori.app`.
- **Windows:** run the `x64-setup.exe` or the `.msi`. The installer is not signed, so click **More info / Run anyway** if SmartScreen warns.
- **Linux:** make the `.AppImage` executable with `chmod +x`, or install the `.deb` with `sudo apt install ./Midori_*_amd64.deb`.
- **Android:** open the `android_aarch64.apk` on the phone and allow installs from your browser or file manager once. Midori needs Android 8 or newer.

Midori offers new versions by itself. This can be turned off in **Settings / General / Updates**.

## Calorie target

Resting energy by the Mifflin-St Jeor formula, times your everyday activity, plus the calories of the day's workouts, plus your own adjustment. Steps and daily active calories are not added, so nothing counts twice. There is no target below 18, because the formula is for adults.

The formula can be off by a few hundred kcal. After 3 to 6 weeks Midori estimates your real need: calories eaten per day minus the change of your weight, at 7700 kcal per kg. The average of your workouts is taken out, because the target adds them on the day. It takes 80 % fully logged days and at least 8 days with a weight. The profile shows the result with its uncertainty, and you decide whether the target uses it. Forgotten entries make it too low.

A food without a value for a nutrient counts as unknown, not as zero. Midori shows how many entries lack a value.

## Target weight

A target weight and a pace are optional. The pace only sets your own adjustment, 275 kcal a day for each 0.25 kg a week. The month you get there comes from the weight of the last 28 days and shows up once the trend clearly leads to the target within two years. It is for adults and cannot be below a BMI of 18.5.

## Health over time

The chart on the Today page rates each finished day from 0 to 100 %. It is the average of what was recorded:

- **Steps and water:** the share of your target.
- **Sleep:** 100 % for 7 to 9 hours, less for shorter or longer sleep.
- **Calories:** 100 % within 10 % of the target of the day, 0 % from 60 % off.

A day needs at least two of these values, missing ones do not count. Past days are rated by your current targets.

Midori is a diary, not a medical device, and gives no medical advice.

## Week in review

The Today page compares the last full week, Monday to Sunday, with the one before and names at most three changes in calories, protein, steps, sleep, workouts and weight, the biggest first. Both weeks need at least 4 days with data, and small changes are left out: below 100 kcal, 10 g protein, 1000 steps, 20 minutes of sleep, one workout or 0.5 kg. Calories and protein need a complete profile with a weight, days below half of your resting energy count as not fully logged. Without a noticeable change the card stays hidden.

## Barcodes

Download the product database once under **Settings**, about 10 MB. After that every scan stays on the device. Midori never updates it on its own, **Update** gets the current version, which is built once a month.

The data comes from Open Food Facts and is entered by volunteers. Midori shows the values before you save a product and points out calories that do not match the nutrients. Saved products become own foods and sync to your other devices. The product database itself does not sync.

## Health Connect

On Android, Midori reads steps, active calories, workouts, sleep, weight and body fat of the last 30 days once you allow it under **Settings**. It never writes to Health Connect. Apps like Samsung Health or Gadgetbridge have to share their data with Health Connect first. The same workout or night from two apps counts once. If several apps or the phone count steps or active calories, the highest total of the day counts. A night belongs to the day you wake up.

## Privacy and data

Midori has no account, no server and no tracking. All data is in `midori.db` in the data folder: `~/Library/Application Support/app.midori/` on macOS, `%APPDATA%\app.midori\` on Windows, `~/.local/share/app.midori/` on Linux. Back up this folder.

Midori only goes online for:

- **Updates:** a check on `mid.jannikmenzel.me`, the download from GitHub Releases.
- **Product database:** the download from GitHub Releases, only when you press the button.
- **Sync:** a WebDAV folder you choose, off by default.

The food database is part of the app, searches and scans stay on the device. The camera is only used while the scanner is open and no picture is stored. Passwords and keys are kept in the secure storage of the system. A forgotten app lock PIN cannot be reset.

## Sync

Phone and desktop can both be used between two syncs. Midori merges entry by entry and the newer change wins. The data is encrypted on the device with a passphrase. The passphrase is the same on every device and cannot be recovered. If you lose it, your data stays on your devices and you start again with an empty folder.

## MCP server

`midori-mcp` offers the app's features as MCP tools for Claude and other AI assistants. It reads and writes the same database, also while the app is closed, and exists on desktop only. Settings can only be changed inside the app. **Settings / General / MCP server** shows the path of the server and can limit access to reading. On macOS:

```bash
claude mcp add midori -- /Applications/Midori.app/Contents/MacOS/midori-mcp
```

## Sponsor

Midori is free and open source. If it helps you, a coffee helps keep it going.

<p><a href="https://buymeacoffee.com/jannikmenzel"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me a Coffee" height="48" /></a></p>

## Contributing

Contributions are welcome. Setup, checks and the Android build are described in [CONTRIBUTING.md](CONTRIBUTING.md), notable changes in [CHANGELOG.md](CHANGELOG.md). Please never attach real health data to issues.

## License

Copyright (c) 2027 Jannik Menzel. Licensed under AGPL-3.0, see `LICENSE`.

- **Food data:** Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0. Karlsruhe. [DOI 10.25826/Data20251217-134202-0](https://doi.org/10.25826/Data20251217-134202-0), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed for Midori, see [`src-tauri/data/`](src-tauri/data/README.md).
- **Product data:** contains data from [Open Food Facts](https://world.openfoodfacts.org), available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). The [file Midori downloads](https://github.com/jannikmenzel/mid/releases/tag/midori-products) is a changed extract under the same license, built by [`scripts/products.py`](scripts/products.py).
- **Reference intakes:** Regulation (EU) No 1169/2011, Annex XIII. Others from EFSA, DGE and own calculation, see [`src-tauri/data/`](src-tauri/data/README.md).
- **Barcode scanner:** [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp), licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).
- **Interface fonts:** Hedvig Letters Serif and JetBrains Mono, licensed under the [SIL Open Font License 1.1](https://openfontlicense.org).
- **Libraries:** all Rust crates and npm packages shipped with the app are listed with their licenses in `THIRD_PARTY_NOTICES.txt`, which is bundled with the app.
