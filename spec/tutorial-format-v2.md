# Cupcake Tutorial Format v2

Status: normative specification.

This document defines format v2 for Cupcake interactive tutorials, including step structure, completion rules, static and runtime conditions, variants, fallback anchors, runtime tokens, and translation overlays.

## 1. Overview

Tutorials are authored once in `content/tutorials/<id>.json` in English (`"en"`), paired with a shared encrypted portable-format seed (`tutorial-seed-v1.cupcakebackup`). The build resolves every static condition per target into `dist/<target>/`, leaving only runtime conditions and runtime tokens for the client engine to resolve on the device.

Format v1 files remain valid inputs. The build continues emitting the v1 bundle under `dist/bundle/` for backward compatibility while emitting resolved v2 bundles under `dist/<target>/`.

## 2. Tutorial document

A tutorial JSON object has these fields:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | Kebab-case slug matching `<id>.json` (`^[a-z0-9]+(?:-[a-z0-9]+)*$`). Cannot be `index` or `legacy-progress-v1`. |
| `version` | integer >= 1 | yes | Structural version of the tutorial. Bumping it resets saved progress on clients. |
| `language` | string | no | BCP 47 language tag (defaults to `"en"`). Emitted explicitly on built v2 tutorials. |
| `title` | string | yes | Non-empty display title. May contain declared `{{token}}` placeholders. |
| `summary` | string | yes | Non-empty short summary shown in the catalog. May contain declared `{{token}}` placeholders. |
| `topic` | string | yes | Topic identifier declared in `contract/topics.json`. |
| `estimatedMinutes` | integer >= 1 | yes | Estimated completion time in minutes. |
| `requires` | Condition | no | Condition controlling whether the tutorial appears in the catalog. |
| `steps` | Step[] | yes | Non-empty ordered list of tutorial steps. |

## 3. Step object

Each entry in `steps` has these fields:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | Non-empty identifier unique within the tutorial. Progress is keyed by `id`. |
| `title` | string | yes | Non-empty step heading. May contain declared `{{token}}` placeholders. |
| `body` | string | yes | Non-empty step instructions. May contain declared `{{token}}` placeholders. |
| `anchor` | string or null | no | Primary UI anchor identifier declared in `contract/anchors.json`. |
| `fallbackAnchor` | string or null | no | Secondary UI anchor used when `anchor` is not mounted or visible (for example, inside an overflow menu or a collapsed navigation pane). |
| `when` | Condition | no | Condition controlling whether this step is included. |
| `variants` | Variant[] | no | Ordered list of conditional overrides for this step. |
| `completion` | Completion | yes | Completion rule that advances the step. |
| `anchorOverrides` | object | no | Legacy v1 per-platform anchor map (`apple`, `android`, `windows`). Accepted during migration and lowered at build time. |
| `bodyOverrides` | object | no | Legacy v1 per-platform body map (`apple`, `android`, `windows`). Accepted during migration and lowered at build time. |

### 3.1 Variants

Each entry in `variants` has:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | conditional | Slug unique within the step (`^[a-z0-9]+(?:-[a-z0-9]+)*$`). Required whenever the variant overrides `title` or `body` so translations stay attached across reordering. |
| `when` | Condition | yes | Condition controlling whether this variant applies. |
| `title` | string | no | Replacement `title`. |
| `body` | string | no | Replacement `body`. |
| `anchor` | string or null | no | Replacement `anchor` (`null` clears the base anchor). |
| `fallbackAnchor` | string or null | no | Replacement `fallbackAnchor` (`null` clears the base fallback anchor). |
| `completion` | Completion | no | Replacement `completion`. |

Rules:
- A variant MUST override at least one of `title`, `body`, `anchor`, `fallbackAnchor`, or `completion`.
- A variant that overrides `title` or `body` MUST declare a unique `id`.
- A variant MUST NOT override `id` or `when`.
- Variants are evaluated in list order. The first matching variant overrides only the fields it specifies on top of the base step; later variants are ignored.

### 3.2 Completion rules

Completion rules are unchanged from v1:

- `{ "kind": "manual" }`
- `{ "kind": "screenVisible", "screen": "<screen>" | "<screen>:<id>" }`
- `{ "kind": "recordExists", "entity": "<entity>", "where": { ... } }`
- `{ "kind": "recordCount", "entity": "<entity>", "delta": <positive int>, "where": { ... } }`
- `{ "kind": "fieldEquals", "entity": "<entity>", "id": "<recordId>", "field": "<field>", "value": <typed value> }`

Screens, entities, fields, predicates (`equals`, `notNull`, `contains`), and record IDs are validated against `contract/screens.json`, `contract/fields.json`, and the built seed tables.

## 4. Condition grammar

A Condition is one of:

1. A non-empty string leaf:
   - A capability name declared in `contract/capabilities.json` (for example, `"translation.onDevice"` or `"device.npu"`).
   - `"target:<id>"` where `<id>` is declared in `contract/targets.json`.
   - `"platform:<id>"` where `<id>` is declared in `contract/targets.json` `platforms`.
2. `{ "all": [Condition, ...] }` with a non-empty array of child conditions (logical AND).
3. `{ "any": [Condition, ...] }` with a non-empty array of child conditions (logical OR).
4. `{ "not": Condition }` (logical NOT).

No other keys, operators, or value types are permitted.

## 5. Build-time (static) resolution

For each target in `contract/targets.json`, the build partially evaluates every condition using three-valued logic (`true`, `false`, `unknown`):

- `"target:<id>"` evaluates to `true` if `<id>` equals the build target, else `false`.
- `"platform:<id>"` evaluates to `true` if `<id>` equals the build target's `platform`, else `false`.
- A capability with `"kind": "static"` evaluates to its boolean value in `targets[target].capabilities`.
- A capability with `"kind": "runtime"` evaluates to `unknown` (retained as the leaf string).
- `{ "not": x }`:
  - if `x` is `true` -> `false`;
  - if `x` is `false` -> `true`;
  - otherwise -> `{ "not": x }`.
- `{ "all": xs }`:
  - if any child is `false` -> `false`;
  - discard children that are `true`;
  - if no children remain -> `true`;
  - if one child remains -> that child;
  - otherwise -> `{ "all": remaining }`.
- `{ "any": xs }`:
  - if any child is `true` -> `true`;
  - discard children that are `false`;
  - if no children remain -> `false`;
  - if one child remains -> that child;
  - otherwise -> `{ "any": remaining }`.

### 5.1 Resolving a tutorial for a target

1. Simplify tutorial `requires`:
   - If `false`, omit the tutorial from `dist/<target>/`.
   - If `true`, omit `requires` from the output tutorial.
   - Otherwise, keep the simplified runtime condition in `requires`.
2. For each step in order:
   - Simplify step `when`:
     - If `false`, drop the step.
     - If `true`, omit `when`.
     - Otherwise, keep the simplified runtime condition in `when`.
   - Lower legacy `anchorOverrides[platform]` and `bodyOverrides[platform]` onto the step's base `anchor` and `body` for the target's `platform`, then omit `anchorOverrides` and `bodyOverrides` from the v2 output.
   - Walk `variants` in order, maintaining a list `kept` of remaining runtime variants:
     - Simplify `variant.when`:
       - If `false`, discard the variant.
       - If `unknown` (a residual runtime condition), append `{ ...variant, when: simplified }` to `kept`.
       - If `true` (always matches if no earlier variant in `kept` matched):
         - For every override field `k` present on this variant (`title`, `body`, `anchor`, `fallbackAnchor`, `completion`), copy the current base step's value for `k` (or `null` for absent `anchor`/`fallbackAnchor`) into each earlier variant in `kept` that does not already specify `k`, so earlier runtime variants keep their exact first-match-wins semantics.
         - Apply this variant's overrides onto the base step.
         - Stop processing later variants (they are unreachable).
   - If `kept` is empty, omit `variants`; otherwise store `kept`.
3. If no steps remain after static resolution, omit the tutorial from `dist/<target>/`.
4. Every condition still present in `dist/<target>/` MUST reference only capabilities declared `"kind": "runtime"`.

## 6. Runtime resolution

Client engines evaluate built per-target tutorials on the device using a `runtimeCapabilities` map (`capabilityName -> boolean`). Missing runtime capability keys evaluate to `false`.

1. **Snapshot rule**: A client MUST capture the runtime capability map once when a tutorial starts and keep that snapshot fixed for the duration of the run so steps do not shift mid-tutorial.
2. **Catalog visibility**:
   - If `requires` is present and evaluates to `false`, the tutorial is hidden.
   - Evaluate each step's `when` (if present); skip steps whose `when` evaluates to `false`.
   - If all steps are skipped, the tutorial is hidden.
3. **Variant selection**: For each kept step, evaluate `variants` in order. If a variant's `when` evaluates to `true`, override only the fields present on that variant onto the base step (`null` on `anchor` or `fallbackAnchor` clears that anchor) and stop checking later variants.
4. **Anchors**: When highlighting a step, attach to `anchor` if present and currently visible; otherwise fall back to `fallbackAnchor` if present and visible; otherwise show the unanchored card.
5. **Progress and version bumps**:
   - Saved progress is keyed by `step.id`.
   - Adding, removing, or changing `requires`, `when`, or `variants` counts as a structural change and requires bumping `version`.
   - Because clients discard saved progress when a tutorial's `version` increases, a step that was previously skipped and later becomes visible starts cleanly from step 1 with no extra migration rule.

## 7. Runtime tokens

Text fields (`tutorial.title`, `tutorial.summary`, `step.title`, `step.body`, and variant `title`/`body`) may embed `{{tokenName}}` placeholders where `tokenName` matches `^[a-z][a-zA-Z0-9._-]*$` and is declared in `contract/capabilities.json` under `tokens`.

- Unknown tokens fail validation at build time.
- Structural conformance resolution leaves `{{tokenName}}` placeholders unexpanded so resolver tests remain independent of device-specific strings.
- At display time, the client replaces each `{{tokenName}}` with:
  1. The runtime value supplied by the app for `tokenName`, if present.
  2. Otherwise, the localized fallback for the tutorial's `language` and `target` if provided, falling back to `contract/capabilities.json` `tokens[tokenName].fallback[target]`.
- Tokens with `"valueKind": "list"` represent an ordered list of strings. Clients MUST format list tokens using the locale formatter for the tutorial's `language` tag (for example, `ListFormatter` on Apple, `android.icu.text.ListFormatter` on Android, or ICU/WinRT on Windows), not the OS display language when the two differ.

## 8. Translation and localization

Format v2 is designed for multi-language tutorials without duplicating structural logic, completion rules, or anchors.

### 8.1 Source language and overlays

- Authoritative source tutorials live in `content/tutorials/<id>.json` in English (`"en"`).
- Translations live in optional overlay files `content/translations/<bcp47>/<id>.json` (for example, `content/translations/ja/run-a-session.json` or `content/translations/zh-Hans/run-a-session.json`).
- A translation overlay contains:
  - `language`: BCP 47 tag matching `<bcp47>`.
  - `tutorialId`: matching `<id>`.
  - `sourceVersion`: integer that MUST match the source tutorial's current `version`.
  - `title`: translated tutorial title.
  - `summary`: translated tutorial summary.
  - `steps`: object keyed by `step.id` covering every step in the source tutorial, each with required non-empty `title` and `body`, and `variants` (object keyed by `variant.id`) translating every `title` and `body` overridden by any variant on that step.
- Optional `content/translations/<bcp47>/tokens.json` may supply localized fallback strings per token and target.

### 8.2 Authoring rules for translatable tutorials

1. Write complete, self-contained sentences in every `title`, `body`, and variant. Never build sentences by concatenating fragments across tokens or variants.
2. Every variant that overrides `title` or `body` MUST declare a stable `id` so translations stay attached if variants are reordered.
3. Preserve `{{tokenName}}` placeholders verbatim in translated strings. Translators may move placeholders anywhere in the sentence to match target-language grammar, but MUST NOT rename them or introduce undeclared tokens.
4. A translation overlay MUST translate every step (`title` and `body`) and every text-overriding variant (`title` and/or `body`) of the tutorial, and its `sourceVersion` MUST match the tutorial's current `version`. Partial translations fail validation and are never emitted. Out-of-date translations fail validation by default (or fall back to English when building with `--allow-stale-translations`), so stale or mixed-language tutorials never ship.

## 9. Catalog index (`index.json`)

Format v2 per-target builds emit `dist/<target>/tutorials/index.json`:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `version` | integer (`1` or `2`) | yes | Format version (`2` for per-target v2 bundles; `1` for legacy `dist/bundle/`). |
| `target` | string | v2 | Target identifier from `contract/targets.json`. |
| `language` | string | v2 | Default BCP 47 language tag (`"en"`). |
| `languages` | string[] | v2 | All BCP 47 languages bundled in this target directory (always includes `"en"`). |
| `tutorials` | string[] | yes | Ordered tutorial IDs shipped in this target bundle. |
| `seedVersion` | integer >= 1 | yes | Shared seed version from `content/seed/source/seed-version.json`. |
| `seedSHA256` | string (64 hex) | yes | Lowercase SHA-256 hex of `tutorial-seed-v1.cupcakebackup`. |
| `tokenFallbacks` | object | v2 | Map of `tokenName -> fallbackString` for this target in `language`. |
