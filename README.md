# Cupcake Tutorials

Shared interactive tutorial content, contracts, schemas, conformance fixtures, and seed builder for Cupcake (Apple, Android, and Windows).

## Repository layout

- `VERSION`: repository semantic version.
- `spec/`: normative format v2 specification (`tutorial-format-v2.md`), target vocabulary (`targets.md`), and versioning policy (`compatibility-policy.md`).
- `schemas/v2/`: JSON Schema Draft 2020-12 definitions for tutorials, catalog indexes, targets, capabilities, and translations.
- `contract/`: shared screens, fields, topics, per-platform anchors (`apple`, `android`, `windows`), build targets (`targets.json`), and capabilities/tokens (`capabilities.json`).
- `content/tutorials/`: ordered tutorial JSON files (`order.json` + `<id>.json`) in English (`en`).
- `content/translations/<bcp47>/`: optional per-language translation overlays (`<id>.json` and `tokens.json`).
- `content/seed/`: Rab10 demo source data (`source/`), seed version (`source/seed-version.json`), and binary attachments (`attachments/`).
- `fixtures/v2/`: resolver and token conformance fixtures (`manifest.json` + `tutorials/`).
- `tools/`: build (`build.mjs`), validation (`validate.mjs`), reference resolver (`lib/conditions.mjs`, `lib/resolver.mjs`), conformance runner (`conformance.mjs`), and unit tests (`*.test.mjs`).
- `cupcake-portable-format/`: pinned git submodule used to build and validate the encrypted `.cupcakebackup` seed.
- `dist/`: generated build output (not committed). Contains:
  - `dist/bundle/`: legacy format v1 bundle for backward compatibility.
  - `dist/<target>/`: resolved format v2 bundles per target (`ios`, `macos`, `android-play`, `android-foss`, `windows`).
  - `dist/contract/`: contract JSON files for app tests.
  - `dist/records/`: generated seed NDJSON tables.

## Prerequisites

- Node.js 20+
- Initialized `cupcake-portable-format` submodule (`git submodule update --init`), or `CUPCAKE_PORTABLE_FORMAT` set to a local checkout.

## Commands

Build the seed, v1 bundle, per-target v2 bundles, and test contracts:

```bash
node tools/build.mjs
```

Build a single target:

```bash
node tools/build.mjs --target android-foss
```

Run validation and resolver unit tests:

```bash
npm test
```

Run format v2 conformance fixtures:

```bash
npm run conformance
```

## Syncing into client apps

From the Apple repository (`Cupcake`):

```bash
node Scripts/sync-tutorials.mjs
node Scripts/sync-tutorials.mjs --check
```

From the Android repository (`CupcakeLIMS`):

```bash
node scripts/sync-tutorials.mjs
node scripts/sync-tutorials.mjs --check
```

Both scripts default to `./cupcake-tutorials` inside each app repo, or accept `--source <path>` or `CUPCAKE_TUTORIALS_REPO`.
