# Cupcake Tutorials

Shared tutorial content, contract definitions, offline tutorial seed data, and deterministic builder for Cupcake LIMS clients (Apple, Android, and Windows).

## Contents

- `contract/`: shared screen, field, topic, and per-platform anchor contracts (`screens.json`, `fields.json`, `topics.json`, `anchors.json`).
- `content/tutorials/`: tutorial step definitions (`*.json`) and display ordering (`order.json`).
- `content/seed/source/`: shared Rab10 demonstration dataset (`rab10-demo.json`), reagent template steps (`rab10-template-steps.json`), monotonic `seed-version.json`, and `legacy-progress-v1.json`.
- `content/seed/attachments/`: small sample media files bundled into the seeded session (under 500 KB total).
- `tools/build.mjs`: deterministic builder that validates the seed against the pinned `cupcake-portable-format` v1 schemas, encrypts `tutorial-seed-v1.cupcakebackup`, and writes the bundle, contract copies, and NDJSON records under `dist/`.
- `tools/validate.mjs` and `tools/validate.test.mjs`: content validator and unit tests.
- `cupcake-portable-format/`: pinned `cupcake-portable-format` submodule (`v1.5.0`).

## Identifier policy

- Every seeded record uses a fixed, deterministic UUID so tutorial completion rules can reference specific records across rebuilds.
- All mutable records (`protocols`, `sections`, `steps`, `reagents`, `step_reagents`, `stored_reagents`, `reagent_actions`, `sessions`, `annotations`, `time_keepers`, `projects`, `instrument_jobs`, `metadata_tables`) keep `sourceServerId: null`.
- Only portable format v1 server-keyed reference containers use a dedicated tutorial-only `sourceServerId` range:
  - `storage_objects`: `900000001`..`900000003` (`Cold Room Shelf A`, `-20°C Freezer`, `Chemical Cabinet`)
  - `instruments`: `900000101`..`900000105`
  - `metadata_tables`: `900000201` (`Rab10 QC Samples`, linked to the seeded job through `metadataTableServerId`). Its columns use negative `localTempColumnId` values (`-900000300`..`-900000303`) so clients treat them as locally created and editable offline.

## How to build and test

Prerequisites: Node.js 20+ and the initialized `cupcake-portable-format` submodule (or `CUPCAKE_PORTABLE_FORMAT` set to a local checkout).

```sh
node tools/build.mjs
node --test tools/validate.test.mjs
```

Optional flags and environment variables:

- `--out <dir>` or `CUPCAKE_TUTORIALS_OUT`: output directory (default `dist/`).
- `--existing-seed <path>`: reuse an existing encrypted `tutorial-seed-v1.cupcakebackup` when its decrypted payload is byte-identical to the rebuilt payload.
- `CUPCAKE_PORTABLE_FORMAT`: override the path to `cupcake-portable-format`.

Outputs written under `dist/` (not committed):

- `dist/bundle/tutorial-seed-v1.cupcakebackup`
- `dist/bundle/tutorials/index.json`
- `dist/bundle/tutorials/legacy-progress-v1.json`
- `dist/bundle/tutorials/*.json`
- `dist/contract/tutorial-contract-{screens,anchors,fields}.json`
- `dist/records/*.ndjson`

## Syncing into client apps

Each client app runs its own sync script against this repository:

- Apple (`Cupcake`): `node Scripts/sync-tutorials.mjs` (or `--check` in CI)
- Android (`CupcakeLIMS`): `node scripts/sync-tutorials.mjs` (or `--check` in CI)

## Authoring tutorials

Add the definition as `content/tutorials/<id>.json`, with an ID that matches its filename and a `topic` from `contract/topics.json`, then add it to `content/tutorials/order.json` in display order next to the other tutorials with the same topic. Keep step IDs stable and bump the definition's `version` when inserting, removing, or reordering steps.

For a new screen, register it in each client and add it to `contract/screens.json`. For a new control, attach its anchor on each client and list the effective identifiers in `contract/anchors.json`. For a new completion field, expose it in each client evaluator and describe its type or seed reference in `contract/fields.json`.

Increase `seedVersion` in `content/seed/source/seed-version.json` when bundled records or attachments change. Tutorial copy edits can keep the existing `seedVersion`.
