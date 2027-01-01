import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  renderTokens,
  resolveTutorialAtRuntime,
  resolveTutorialForTarget
} from "./lib/resolver.mjs";
import {
  loadContracts,
  validateBuiltTutorial,
  validateContracts,
  validateTranslation,
  validateTutorialV2
} from "./validate.mjs";

const contract = loadContracts();

const tables = {
  protocols: [
    {
      id: "11111111-0000-4000-8000-000000000001",
      sections: [
        {
          id: "11111111-0001-4000-8000-000000000001",
          steps: [{ id: "11111111-0002-4000-8000-000000010001" }]
        }
      ]
    }
  ],
  sessions: [{ id: "33333333-0000-4000-8000-000000000001" }],
  storage_objects: [{ id: "s", sourceServerId: "900000001" }],
  instruments: [{ id: "i", sourceServerId: "900000101" }],
  reagents: [],
  stored_reagents: [],
  reagent_actions: [],
  step_reagents: [],
  annotations: [],
  time_keepers: [],
  projects: [],
  instrument_jobs: [],
  metadata_tables: []
};

function makeTutorial(overrides = {}) {
  return {
    id: "v2-test",
    version: 1,
    title: "Test tutorial",
    summary: "Summary.",
    topic: "getting-started",
    estimatedMinutes: 1,
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Body 1.",
        completion: { kind: "manual" }
      }
    ],
    ...overrides
  };
}

test("contracts pass validation", () => {
  assert.doesNotThrow(() => validateContracts(contract));
});

test("rejects undeclared capability in condition", () => {
  const tutorial = makeTutorial({ requires: "device.nonexistent" });
  assert.throws(() => validateTutorialV2(tutorial, tables, contract), /Unknown capability/);
});

test("rejects unknown target and platform in condition", () => {
  assert.throws(
    () => validateTutorialV2(makeTutorial({ requires: "target:linux" }), tables, contract),
    /Unknown target/
  );
  assert.throws(
    () => validateTutorialV2(makeTutorial({ requires: "platform:web" }), tables, contract),
    /Unknown platform/
  );
});

test("rejects static condition that is always false for every target", () => {
  const alwaysFalseStatic = makeTutorial({
    requires: { all: ["transcription.appleSpeech", "transcription.whisperCpp"] }
  });
  assert.throws(
    () => validateTutorialV2(alwaysFalseStatic, tables, contract),
    /always false for every target/
  );

  const npuCurrentlyDisabled = makeTutorial({
    steps: [
      {
        id: "npu-step",
        title: "NPU",
        body: "NPU body.",
        when: { all: ["transcription.npu", "device.npu"] },
        completion: { kind: "manual" }
      }
    ]
  });
  assert.throws(
    () => validateTutorialV2(npuCurrentlyDisabled, tables, contract),
    /always false for every target/
  );
});

test("rejects runtime condition in built tutorial naming non-runtime capability", () => {
  const leakedStatic = makeTutorial({
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Body 1.",
        when: "translation.onDevice",
        completion: { kind: "manual" }
      }
    ]
  });
  assert.throws(
    () => validateBuiltTutorial(leakedStatic, contract),
    /non-runtime capability translation\.onDevice/
  );

  const leakedTarget = makeTutorial({
    requires: "target:ios"
  });
  assert.throws(
    () => validateBuiltTutorial(leakedTarget, contract),
    /static target target:ios/
  );
});

test("rejects undeclared token in title, body, and variant", () => {
  assert.throws(
    () => validateTutorialV2(makeTutorial({ title: "Using {{unknown.token}}" }), tables, contract),
    /undeclared token \{\{unknown\.token\}\}/
  );
  assert.throws(
    () =>
      validateTutorialV2(
        makeTutorial({
          steps: [
            {
              id: "s1",
              title: "Step 1",
              body: "Use {{badToken}}.",
              completion: { kind: "manual" }
            }
          ]
        }),
        tables,
        contract
      ),
    /undeclared token \{\{badToken\}\}/
  );
  assert.throws(
    () =>
      validateTutorialV2(
        makeTutorial({
          steps: [
            {
              id: "s1",
              title: "Step 1",
              body: "Base.",
              variants: [
                {
                  id: "v1",
                  when: "platform:android",
                  body: "Android {{missing.token}}."
                }
              ],
              completion: { kind: "manual" }
            }
          ]
        }),
        tables,
        contract
      ),
    /undeclared token \{\{missing\.token\}\}/
  );
});

test("rejects variant with no override fields or unknown field", () => {
  assert.throws(
    () =>
      validateTutorialV2(
        makeTutorial({
          steps: [
            {
              id: "s1",
              title: "Step 1",
              body: "Base.",
              variants: [{ id: "empty", when: "platform:android" }],
              completion: { kind: "manual" }
            }
          ]
        }),
        tables,
        contract
      ),
    /must override at least one field/
  );

  assert.throws(
    () =>
      validateTutorialV2(
        makeTutorial({
          steps: [
            {
              id: "s1",
              title: "Step 1",
              body: "Base.",
              variants: [{ when: "platform:android", stepId: "changed", body: "X" }],
              completion: { kind: "manual" }
            }
          ]
        }),
        tables,
        contract
      ),
    /unsupported field stepId/
  );
});

test("validates platform-scoped anchors only on platforms where step can run", () => {
  const androidOnly = makeTutorial({
    requires: "platform:android",
    steps: [
      {
        id: "s1",
        title: "Android storage",
        body: "Open storage.",
        anchor: "tab.storage",
        fallbackAnchor: "more.projects",
        completion: { kind: "manual" }
      }
    ]
  });
  assert.doesNotThrow(() => validateTutorialV2(androidOnly, tables, contract));

  const badFallback = makeTutorial({
    requires: "platform:apple",
    steps: [
      {
        id: "s1",
        title: "Apple step",
        body: "Open inventory.",
        anchor: "tab.inventory",
        fallbackAnchor: "tab.storage",
        completion: { kind: "manual" }
      }
    ]
  });
  assert.throws(() => validateTutorialV2(badFallback, tables, contract), /unknown apple anchor tab\.storage/);
});

test("translation overlay applies localized text and preserves structure and tokens", () => {
  const source = makeTutorial({
    id: "transcribe-notes",
    version: 2,
    steps: [
      {
        id: "overview",
        title: "Offline transcription",
        body: "Transcribe with {{transcription.engines}}.",
        variants: [
          {
            id: "foss",
            when: "platform:android",
            body: "Transcribe with {{transcription.engines}}. No translation."
          }
        ],
        completion: { kind: "manual" }
      }
    ]
  });
  const french = {
    language: "fr",
    tutorialId: "transcribe-notes",
    sourceVersion: 2,
    title: "Transcription hors ligne",
    summary: "Transcrivez des notes audio sur cet appareil.",
    steps: {
      overview: {
        title: "Transcription locale",
        body: "Transcrivez avec {{transcription.engines}}.",
        variants: {
          foss: {
            body: "Transcrivez avec {{transcription.engines}}. La traduction n'est pas incluse."
          }
        }
      }
    }
  };
  assert.doesNotThrow(() => validateTranslation(french, source, contract));

  const builtFoss = resolveTutorialForTarget(source, "android-foss", contract, french);
  assert.equal(builtFoss.language, "fr");
  assert.equal(
    builtFoss.steps[0].body,
    "Transcrivez avec {{transcription.engines}}. La traduction n'est pas incluse."
  );

  const rendered = renderTokens(
    builtFoss.steps[0].body,
    { "transcription.engines": ["Whisper", "Reconnaissance vocale"] },
    "android-foss",
    contract,
    builtFoss.language
  );
  assert.equal(
    rendered,
    "Transcrivez avec Whisper et Reconnaissance vocale. La traduction n'est pas incluse."
  );
});

test("rejects translation with unknown step id, unknown variant id, or undeclared token", () => {
  const source = makeTutorial({
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Body 1.",
        variants: [{ id: "v1", when: "platform:android", body: "Android body." }],
        completion: { kind: "manual" }
      }
    ]
  });
  assert.throws(
    () =>
      validateTranslation(
        {
          language: "fr",
          tutorialId: "v2-test",
          sourceVersion: 1,
          title: "Titre",
          summary: "Resume",
          steps: { missing: { title: "T", body: "X" } }
        },
        source,
        contract
      ),
    /unknown step id missing/
  );
  assert.throws(
    () =>
      validateTranslation(
        {
          language: "fr",
          tutorialId: "v2-test",
          sourceVersion: 1,
          title: "Titre",
          summary: "Resume",
          steps: { s1: { title: "Etape 1", body: "Corps 1", variants: { nope: { body: "X" } } } }
        },
        source,
        contract
      ),
    /unknown variant id nope/
  );
  assert.throws(
    () =>
      validateTranslation(
        {
          language: "fr",
          tutorialId: "v2-test",
          sourceVersion: 1,
          title: "Titre",
          summary: "Resume",
          steps: {
            s1: {
              title: "Etape 1",
              body: "Avec {{fake.token}}.",
              variants: { v1: { body: "Corps Android." } }
            }
          }
        },
        source,
        contract
      ),
    /undeclared token \{\{fake\.token\}\}/
  );
});

test("rejects partial translations that leave steps, fields, or text variants untranslated", () => {
  const source = makeTutorial({
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Body 1.",
        variants: [
          { id: "v-text", when: "platform:android", body: "Android body." },
          { when: "platform:apple", anchor: "tab.inventory" }
        ],
        completion: { kind: "manual" }
      },
      {
        id: "s2",
        title: "Step 2",
        body: "Body 2.",
        completion: { kind: "manual" }
      }
    ]
  });

  const missingSecondStep = {
    language: "ja",
    tutorialId: "v2-test",
    sourceVersion: 1,
    title: "テスト",
    summary: "概要",
    steps: {
      s1: {
        title: "ステップ1",
        body: "本文1",
        variants: { "v-text": { body: "Android 本文" } }
      }
    }
  };
  assert.throws(
    () => validateTranslation(missingSecondStep, source, contract),
    /missing translation for step s2/
  );
  assert.throws(
    () => resolveTutorialForTarget(source, "ios", contract, missingSecondStep),
    /missing step s2/
  );

  const missingStepTitle = {
    language: "ja",
    tutorialId: "v2-test",
    sourceVersion: 1,
    title: "テスト",
    summary: "概要",
    steps: {
      s1: {
        body: "本文1",
        variants: { "v-text": { body: "Android 本文" } }
      },
      s2: { title: "ステップ2", body: "本文2" }
    }
  };
  assert.throws(
    () => validateTranslation(missingStepTitle, source, contract),
    /step s1 title must be a non-empty string/
  );

  const missingVariantTranslation = {
    language: "ja",
    tutorialId: "v2-test",
    sourceVersion: 1,
    title: "テスト",
    summary: "概要",
    steps: {
      s1: { title: "ステップ1", body: "本文1" },
      s2: { title: "ステップ2", body: "本文2" }
    }
  };
  assert.throws(
    () => validateTranslation(missingVariantTranslation, source, contract),
    /missing translation for variant v-text/
  );
  assert.throws(
    () => resolveTutorialForTarget(source, "android-play", contract, missingVariantTranslation),
    /missing variant v-text/
  );
});

test("rejects out-of-date translation whose sourceVersion does not match tutorial version", () => {
  const source = makeTutorial({ version: 3 });
  const stale = {
    language: "ja",
    tutorialId: "v2-test",
    sourceVersion: 1,
    title: "古い翻訳",
    summary: "古い概要",
    steps: {
      s1: { title: "ステップ1", body: "古い手順" }
    }
  };
  assert.throws(
    () => validateTranslation(stale, source, contract),
    /sourceVersion 1 does not match tutorial version 3/
  );
  assert.throws(
    () => resolveTutorialForTarget(source, "ios", contract, stale),
    /sourceVersion 1 does not match tutorial version 3/
  );
});

test("requires id on variants that override title or body while allowing id-less anchor variants", () => {
  const missingIdOnBodyVariant = makeTutorial({
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Base body.",
        variants: [{ when: "platform:android", body: "Android body." }],
        completion: { kind: "manual" }
      }
    ]
  });
  assert.throws(
    () => validateTutorialV2(missingIdOnBodyVariant, tables, contract),
    /overrides text and must declare an id/
  );

  const missingIdOnTitleVariant = makeTutorial({
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Base body.",
        variants: [{ when: "platform:android", title: "Android title" }],
        completion: { kind: "manual" }
      }
    ]
  });
  assert.throws(
    () => validateTutorialV2(missingIdOnTitleVariant, tables, contract),
    /overrides text and must declare an id/
  );

  const anchorOnlyWithoutId = makeTutorial({
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Base body.",
        anchor: "tab.inventory",
        variants: [{ when: "platform:android", anchor: "tab.storage" }],
        completion: { kind: "manual" }
      }
    ]
  });
  assert.doesNotThrow(() => validateTutorialV2(anchorOnlyWithoutId, tables, contract));

  const legacyBodyOverridesSource = makeTutorial({
    steps: [
      {
        id: "s1",
        title: "Step 1",
        body: "Base body.",
        bodyOverrides: { android: "Android body." },
        completion: { kind: "manual" }
      }
    ]
  });
  assert.throws(
    () =>
      validateTranslation(
        {
          language: "ja",
          tutorialId: "v2-test",
          sourceVersion: 1,
          title: "テスト",
          summary: "概要",
          steps: { s1: { title: "ステップ1", body: "本文1" } }
        },
        legacyBodyOverridesSource,
        contract
      ),
    /legacy bodyOverrides/
  );
});

test("version bump restarts saved progress when a previously skipped step appears", () => {
  const v1 = makeTutorial({
    id: "versioned-flow",
    version: 1,
    steps: [
      { id: "intro", title: "Intro", body: "Start.", completion: { kind: "manual" } },
      {
        id: "watch-extra",
        title: "Watch",
        body: "Use watch.",
        when: "device.watchPaired",
        completion: { kind: "manual" }
      }
    ]
  });
  const v2 = makeTutorial({
    id: "versioned-flow",
    version: 2,
    steps: [
      { id: "intro", title: "Intro", body: "Start.", completion: { kind: "manual" } },
      {
        id: "watch-extra",
        title: "Watch",
        body: "Use watch.",
        completion: { kind: "manual" }
      }
    ]
  });
  const resolvedV1 = resolveTutorialAtRuntime(v1, "ios", { "device.watchPaired": false }, contract);
  assert.deepEqual(resolvedV1.steps.map((s) => s.id), ["intro"]);
  const savedProgress = { tutorialVersion: resolvedV1.version, completedStepIds: ["intro"] };

  const resolvedV2 = resolveTutorialAtRuntime(v2, "ios", { "device.watchPaired": false }, contract);
  assert.deepEqual(resolvedV2.steps.map((s) => s.id), ["intro", "watch-extra"]);
  const effectiveCompleted =
    savedProgress.tutorialVersion === resolvedV2.version ? savedProgress.completedStepIds : [];
  assert.deepEqual(effectiveCompleted, []);
});

test("WP5 content resolves target differences cleanly across all five targets", () => {
  const tutorialsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../content/tutorials");
  const load = (id) => JSON.parse(fs.readFileSync(path.join(tutorialsDir, `${id}.json`), "utf8"));

  const richMedia = load("rich-media-notes");
  const richWindows = resolveTutorialForTarget(richMedia, "windows", contract);
  assert.equal(richWindows.steps.length, 4);
  assert.ok(!richWindows.steps.some((s) => s.id === "media-transcription-overview"));

  const richFoss = resolveTutorialForTarget(richMedia, "android-foss", contract);
  assert.equal(richFoss.steps.length, 5);
  const richPlay = resolveTutorialForTarget(richMedia, "android-play", contract);
  assert.deepEqual(richFoss.steps, richPlay.steps);
  assert.match(richFoss.steps[4].body, /transcribe and translate/);
  assert.equal(richFoss.steps[4].variants.length, 1);
  assert.deepEqual(richFoss.steps[4].variants[0].when, { not: "device.whisperModelDownloaded" });

  const richIos = resolveTutorialForTarget(richMedia, "ios", contract);
  assert.match(richIos.steps[4].body, /transcribe and translate/);
  assert.equal(richIos.steps[4].variants.length, 1);

  const scan = load("scan-a-reagent");
  assert.equal(resolveTutorialForTarget(scan, "windows", contract), null);
  assert.equal(resolveTutorialForTarget(scan, "ios", contract).steps[0].anchor, "tab.inventory");
  assert.equal(resolveTutorialForTarget(scan, "android-play", contract).steps[0].anchor, "tab.storage");

  const bench = load("bench-mode");
  assert.equal(resolveTutorialForTarget(bench, "windows", contract), null);
  assert.match(resolveTutorialForTarget(bench, "ios", contract).steps[4].body, /Apple Watch/);
  assert.match(resolveTutorialForTarget(bench, "android-play", contract).steps[4].body, /Wear OS/);
  assert.doesNotMatch(resolveTutorialForTarget(bench, "macos", contract).steps[4].body, /Watch|Wear OS/);
  assert.doesNotMatch(resolveTutorialForTarget(bench, "android-foss", contract).steps[2].body, /wake word/);

  const benchCommands = load("bench-mode-commands");
  assert.equal(resolveTutorialForTarget(benchCommands, "windows", contract), null);
  assert.doesNotMatch(resolveTutorialForTarget(benchCommands, "android-foss", contract).steps[5].body, /wake word/);

  const accessible = load("accessible-bench");
  assert.equal(resolveTutorialForTarget(accessible, "windows", contract), null);
  assert.match(resolveTutorialForTarget(accessible, "ios", contract).steps[4].body, /Apple Watch/);
  assert.match(resolveTutorialForTarget(accessible, "android-play", contract).steps[4].body, /Wear OS/);
  assert.doesNotMatch(resolveTutorialForTarget(accessible, "macos", contract).steps[4].body, /Watch|Wear OS/);

  const backup = load("back-up-your-notebook");
  assert.equal(resolveTutorialForTarget(backup, "windows", contract), null);
  assert.ok(resolveTutorialForTarget(backup, "ios", contract) !== null);

  const tour = load("find-your-way-around");
  assert.match(resolveTutorialForTarget(tour, "ios", contract).steps[5].body, /gear next to the tabs/);
  assert.match(resolveTutorialForTarget(tour, "macos", contract).steps[5].body, /Cupcake > Settings/);
  assert.match(resolveTutorialForTarget(tour, "android-play", contract).steps[5].body, /More tab/);
  assert.match(resolveTutorialForTarget(tour, "windows", contract).steps[5].body, /navigation pane/);
});
