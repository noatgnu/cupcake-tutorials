# Versioning and Compatibility Policy

## 1. Version axes

Three independent versions govern `cupcake-tutorials`:

1. **Repository release version** (`VERSION` and git tags `vX.Y.Z`): semantic version of the contracts, specs, schemas, tools, and content.
2. **Format version** (`1` or `2`): the tutorial JSON and `index.json` schema version.
   - Format `1` is the legacy single-bundle format (`dist/bundle/`) using `anchorOverrides` and `bodyOverrides`.
   - Format `2` adds `requires`, `when`, `variants`, `fallbackAnchor`, `language`, `{{token}}` placeholders, `contract/targets.json`, `contract/capabilities.json`, per-target builds (`dist/<target>/`), and translation overlays.
3. **Per-tutorial `version`** (positive integer inside each `content/tutorials/<id>.json`) and **seed version** (`content/seed/source/seed-version.json`):
   - Clients reset a user's saved progress for a tutorial whenever that tutorial's `version` increases.
   - Clients rebuild the isolated tutorial notebook from `tutorial-seed-v1.cupcakebackup` whenever `seedVersion` or `seedSHA256` changes.

## 2. When to bump a tutorial's `version`

Bump `version` on a tutorial whenever:
- A step is added, removed, or reordered, or a step's `id` changes.
- A step's `completion` rule changes.
- A tutorial's `requires`, a step's `when`, or a step's `variants` is added, removed, or changed in a way that alters which steps appear or how they complete.

Minor copy-only edits that do not change step IDs, order, completion rules, or visibility conditions do not require a `version` bump (unless translations need re-review; update `sourceVersion` in translation overlays accordingly).

## 3. Repository release version rules (`VERSION`)

- **Patch (`vX.Y.Z+1`)**: copy fixes, new or updated translations, or bug fixes in build/validation tools with no contract or schema changes.
- **Minor (`vX.Y+1.0`)**: adding a new tutorial, adding a new static or runtime capability, adding a new token, adding a new target, adding a new anchor/screen/field, or enabling a capability on an existing target. Older engines ignore unknown optional fields when reading compatible bundles.
- **Major (`vX+1.0.0`)**: breaking changes to the condition grammar, completion rule semantics, required fields, or removing a target/capability still referenced by shipped clients.

## 4. Backward compatibility with format v1

- Existing v1 tutorials MUST continue to validate and build cleanly into `dist/bundle/` with byte-identical output when their content is unchanged.
- `anchorOverrides` and `bodyOverrides` remain accepted in source tutorials during migration and are lowered onto per-target outputs in `dist/<target>/`.
- Removing `anchorOverrides` and `bodyOverrides` support requires a major format version bump.

## 5. Conformance fixtures

- Conformance cases under `fixtures/v2/` define the authoritative reference behavior of the format v2 resolver and validator.
- Every client engine (Apple Swift, Android Kotlin, Windows C#) runs the same `fixtures/v2/manifest.json` cases in its unit tests against its own resolver.
- Once a release tag is published, existing conformance cases MUST NOT have their expected results weakened; add new cases for new behavior.
