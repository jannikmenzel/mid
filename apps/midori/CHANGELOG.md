# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Sync can be disconnected in the settings

## [0.2.0] - 2026-12-29

### Added

- Scanned products show whether they are vegan or vegetarian and which allergens they contain. Update the product database in the settings once for the allergens
- The barcode scanner shows a frame for the barcode

### Changed

- Sync is encrypted, the server can no longer read your data. Set the same passphrase on every device in the sync settings
- The window opens with the size and in the place it had last

### Fixed

- Escape closes only the search, not the window below it
- An app left open overnight moves on to the new day, before water landed on yesterday
- A dish still counts as containing meat after the meat dish inside it was deleted
- The current weight is the same on all devices when a day has several without a time
- Errors while loading are shown on Today, Nutrition and Nutrients, and a day with foods of unknown calories is no longer called below target
- Food can be created when the barcode lookup fails, a running download of the product database stays visible, and quick taps on water still count for the target
- Header and tab bar no longer sit under the system bars on some Android phones, and the app icon there has its dark background
- Changing the day and the health chart are much faster with a long history
- No warning about page sizes on newer Android phones
- Changes are also synced when you quit with Cmd+Q
- The menu bar on the Mac follows the language

## [0.1.0] - 2026-12-25

The first release of Midori, for macOS, Windows, Linux and Android.

### Added

- Today page as the start: calories, macros, water with quick add and undo, steps and weight of a day, and how your health develops from steps, sleep, calories and water
- Week in review on the Today page: what changed most in the last full week compared to the week before
- Food diary: search the German food database BLS, log what you eat, see what is left of the day, where the energy comes from and how your calories develop, synced between devices
- Quick logging: the foods you often eat at a meal come up first with your last amount, several foods are logged at once, and every food has a usual portion like a piece, slice or glass
- Dishes: save recurring meals and log them with one tap
- Own foods and favourites
- A look at the day at the top of Nutrition, Fitness and Sleep: how close you are to your calories, how much you moved and how well you slept
- Short animations when you reach your water or protein target, save a dish or log food
- Barcodes: scan a package on Android or type its number, check the values and log it. Works offline with a product database of Open Food Facts that you download in the settings
- Diet: choose pescetarian, vegetarian or vegan during setup or in the settings. Suggestions leave out what does not fit, and a scanned product tells you if it does not or if nobody knows
- Fitness: track weight and body fat day by day with a weight trend whose line also follows your body fat, log workouts
- Sleep: duration, times and sleep phases of each night next to your average, from Health Connect or by hand
- Daily targets for calories, macros, water and steps from your profile, with the calories of your workouts added
- Measured calorie need: Midori estimates from your diary and weight what you really use, and you can use it for the target instead of the formula
- Target weight: set a weight and a pace, see it below the weight chart and when you get there at your current trend
- Health Connect on Android: steps, active calories, workouts, sleep, weight and body fat of the last 30 days come in on their own, the same steps, workout or night from two apps count once, and days without your watch or ring are left out
- Nutrients: vitamins, minerals and more for a day or as an average over up to a year, against reference values. Tap one to see where it comes from and what would help
- App lock with PIN, sync over WebDAV, search, an MCP server for AI assistants on desktop, light and dark theme, English and German, updates offered by the app
