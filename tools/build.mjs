import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveTutorialForTarget } from "./lib/resolver.mjs";
import {
  loadContracts,
  validateBuiltTutorial,
  validateContracts,
  validateTranslation,
  validateTutorialV2
} from "./validate.mjs";

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TOOLS_DIR, "..");
const CONTENT_DIR = path.join(REPO_ROOT, "content");
const SEED_DIR = path.join(CONTENT_DIR, "seed");
const TUTORIALS_DIR = path.join(CONTENT_DIR, "tutorials");
const TRANSLATIONS_DIR = path.join(CONTENT_DIR, "translations");
const CONTRACT_DIR = path.join(REPO_ROOT, "contract");
const FORMAT_REPO = path.resolve(
  process.env.CUPCAKE_PORTABLE_FORMAT ||
    path.join(REPO_ROOT, "cupcake-portable-format")
);

const PASSPHRASE = "cupcake-tutorial-seed-v1";
const SEED_TIMESTAMP_MS = 1765632000000;
const PROTOCOL_ID = "11111111-0000-4000-8000-000000000001";
const SESSION_ID = "33333333-0000-4000-8000-000000000001";
const PROJECT_ID = "44444444-0000-4000-8000-000000000001";
const JOB_ID = "55555555-0000-4000-8000-000000000001";
const METADATA_TABLE_ID = "66666666-0000-4000-8000-000000000001";
const METADATA_TABLE_SERVER_ID = "900000201";
const METADATA_TABLE_NAME = "Rab10 QC Samples";
const KANAMYCIN_STORED_INDEX = 1;
const KANAMYCIN_BARCODE = "CUP-KAN-0001";
const TEXT_ANNOTATION_ID = "33333333-0001-4000-8000-000000000001";
const IMAGE_ANNOTATION_ID = "33333333-0001-4000-8000-000000000002";
const AUDIO_ANNOTATION_ID = "33333333-0001-4000-8000-000000000003";
const TIME_KEEPER_ID = "33333333-0002-4000-8000-000000000001";
const SAMPLE_ACTION_ID = "22222222-0003-4000-8000-000000000001";

const STORAGE_SERVER_ID_BASE = 900000001;
const INSTRUMENT_SERVER_ID_BASE = 900000101;

const ALLOWED_COMPLETION_KINDS = new Set([
  "screenVisible",
  "recordExists",
  "recordCount",
  "fieldEquals",
  "manual"
]);

function pad(value, width) {
  return String(value).padStart(width, "0");
}

function sectionUuid(sectionIndex) {
  return `11111111-0001-4000-8000-${pad(sectionIndex + 1, 12)}`;
}

function stepUuid(sectionIndex, stepIndex) {
  return `11111111-0002-4000-8000-000000${pad(sectionIndex + 1, 2)}00${pad(stepIndex + 1, 2)}`;
}

function reagentUuid(index) {
  return `22222222-0000-4000-8000-${pad(index + 1, 12)}`;
}

function storedReagentUuid(index) {
  return `22222222-0001-4000-8000-${pad(index + 1, 12)}`;
}

function stepReagentUuid(index) {
  return `22222222-0002-4000-8000-${pad(index + 1, 12)}`;
}

function encodeNdjson(rows) {
  return Buffer.from(rows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf8");
}

function validateTutorials(tutorialsDir, topics) {
  const filenames = fs
    .readdirSync(tutorialsDir)
    .filter((name) => name.endsWith(".json") && name !== "order.json")
    .sort();
  if (filenames.length === 0) {
    throw new Error("No tutorial JSON files found in content/tutorials");
  }
  const order = JSON.parse(fs.readFileSync(path.join(tutorialsDir, "order.json"), "utf8"));
  const expected = new Set(filenames.map((name) => name.slice(0, -5)));
  if (
    !Array.isArray(order) ||
    order.length !== expected.size ||
    new Set(order).size !== expected.size ||
    order.some((id) => !expected.has(id))
  ) {
    throw new Error("Tutorial order must list each tutorial file exactly once");
  }
  const finishedTopics = new Set();
  let currentTopic = null;
  const files = [];
  for (const id of order) {
    const name = `${id}.json`;
    const fullPath = path.join(tutorialsDir, name);
    const raw = fs.readFileSync(fullPath, "utf8");
    const parsed = JSON.parse(raw);
    if (id === "index" || id === "legacy-progress-v1") {
      throw new Error(`Tutorial id ${id} is reserved for catalog metadata`);
    }
    if (parsed.id !== id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
      throw new Error(`Tutorial ${name} must have an id matching its filename`);
    }
    if (!Number.isSafeInteger(parsed.version) || parsed.version < 1) {
      throw new Error(`Tutorial ${name} unsupported version ${parsed.version}`);
    }
    if (typeof parsed.title !== "string" || typeof parsed.summary !== "string") {
      throw new Error(`Tutorial ${name} missing title or summary`);
    }
    if (!topics.includes(parsed.topic)) {
      throw new Error(`Tutorial ${name} has unknown topic ${JSON.stringify(parsed.topic)}`);
    }
    if (parsed.topic !== currentTopic) {
      if (finishedTopics.has(parsed.topic)) {
        throw new Error(`Tutorial ${name} must be listed next to the other ${parsed.topic} tutorials`);
      }
      if (currentTopic !== null) finishedTopics.add(currentTopic);
      currentTopic = parsed.topic;
    }
    if (!Number.isInteger(parsed.estimatedMinutes) || parsed.estimatedMinutes < 1) {
      throw new Error(`Tutorial ${name} invalid estimatedMinutes`);
    }
    if (!Array.isArray(parsed.steps) || parsed.steps.length === 0) {
      throw new Error(`Tutorial ${name} must have at least one step`);
    }
    const seenStepIds = new Set();
    for (const step of parsed.steps) {
      if (typeof step.id !== "string" || !step.id || seenStepIds.has(step.id)) {
        throw new Error(`Tutorial ${name} has invalid or duplicate step id ${step.id}`);
      }
      seenStepIds.add(step.id);
      if (typeof step.title !== "string" || typeof step.body !== "string") {
        throw new Error(`Tutorial ${name} step ${step.id} missing title or body`);
      }
      if (!step.completion || !ALLOWED_COMPLETION_KINDS.has(step.completion.kind)) {
        throw new Error(`Tutorial ${name} step ${step.id} has unknown completion kind`);
      }
    }
    files.push({ id, name, fullPath, raw, parsed });
  }
  return files;
}

function loadTranslations(tutorialFiles, contract, { allowStale = false } = {}) {
  const byLanguage = new Map();
  if (!fs.existsSync(TRANSLATIONS_DIR)) {
    return byLanguage;
  }
  const byId = new Map(tutorialFiles.map((file) => [file.id, file.parsed]));
  const langDirs = fs
    .readdirSync(TRANSLATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const lang of langDirs) {
    const dir = path.join(TRANSLATIONS_DIR, lang);
    const overlays = new Map();
    let tokenFallbacks = null;
    for (const entry of fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort()) {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, entry), "utf8"));
      if (entry === "tokens.json") {
        tokenFallbacks = parsed;
        continue;
      }
      const id = entry.slice(0, -5);
      const source = byId.get(id);
      if (!source) {
        throw new Error(`Translation ${lang}/${entry} references unknown tutorial ${id}`);
      }
      if (parsed.language !== lang) {
        throw new Error(`Translation ${lang}/${entry} language ${parsed.language} does not match directory ${lang}`);
      }
      if (allowStale && parsed.sourceVersion !== source.version) {
        console.warn(
          `Skipping stale translation ${lang}/${id} (sourceVersion ${parsed.sourceVersion} != ${source.version}); falling back to English.`
        );
        continue;
      }
      validateTranslation(parsed, source, contract);
      overlays.set(id, parsed);
    }
    if (overlays.size > 0 || tokenFallbacks) {
      byLanguage.set(lang, { overlays, tokenFallbacks });
    }
  }
  return byLanguage;
}

async function importFormatLibs() {
  const libDir = path.join(FORMAT_REPO, "tools", "lib");
  const payload = await import(pathToFileURL(path.join(libDir, "payload.mjs")).href);
  const envelope = await import(pathToFileURL(path.join(libDir, "envelope.mjs")).href);
  const validator = await import(pathToFileURL(path.join(libDir, "notebook-validator.mjs")).href);
  return { payload, envelope, validator };
}

const REAGENT_MARKUP = /<cupcake-reagent name="([^"]+)"( scalable="true")?>(.*?)<span class="component-amount">([0-9]+(?:\.[0-9]+)?) ([^<]+)<\/span>(.*?)<\/cupcake-reagent>/g;

function buildTables(demo, templateSteps, deterministicUuidV3) {
  const storageObjects = demo.storageLocations.map((location, index) => {
    const serverId = String(STORAGE_SERVER_ID_BASE + index);
    return {
      id: deterministicUuidV3(`cupcake:portable:v1:storage-object:${serverId}`),
      sourceServerId: serverId,
      objectType: location.type,
      name: location.name,
      description: null,
      parentStorageObjectId: null,
      parentStorageObjectServerId: null,
      parentStorageObjectName: null,
      accessLabGroupServerIds: [],
      canDelete: false,
      ownerUsername: null,
      pngBase64: null,
      createdAtUnixMs: SEED_TIMESTAMP_MS,
      updatedAtUnixMs: SEED_TIMESTAMP_MS
    };
  });

  const instruments = demo.instruments.map((instrument, index) => {
    const serverId = String(INSTRUMENT_SERVER_ID_BASE + index);
    return {
      id: deterministicUuidV3(`cupcake:portable:v1:instrument:${serverId}`),
      sourceServerId: serverId,
      name: instrument.name,
      description: instrument.description,
      enabled: true,
      acceptsBookings: true,
      allowOverlappingBookings: false,
      maintenanceOverdue: false,
      metadataTableServerId: null,
      ownerServerId: null,
      ownerUsername: null,
      isVaulted: false,
      createdAtUnixMs: SEED_TIMESTAMP_MS,
      updatedAtUnixMs: SEED_TIMESTAMP_MS
    };
  });

  const reagents = demo.reagents.map((reagent, index) => ({
    id: reagentUuid(index),
    sourceServerId: null,
    name: reagent.name,
    unit: reagent.unit,
    createdAtUnixMs: SEED_TIMESTAMP_MS,
    updatedAtUnixMs: SEED_TIMESTAMP_MS
  }));

  const reagentIndexByKey = new Map();
  reagents.forEach((reagent, index) => {
    reagentIndexByKey.set(`${reagent.name.toLowerCase()}\0${reagent.unit.toLowerCase()}`, index);
  });

  const storedReagents = demo.reagents.map((reagent, index) => {
    const storage = storageObjects[index % storageObjects.length];
    const currentQuantity = index === 0 ? reagent.quantity - 50 : reagent.quantity;
    return {
      id: storedReagentUuid(index),
      sourceServerId: null,
      reagentId: reagentUuid(index),
      reagentServerId: null,
      reagentName: reagent.name,
      reagentUnit: reagent.unit,
      storageObjectId: storage.id,
      storageObjectServerId: storage.sourceServerId,
      storageObjectName: storage.name,
      quantity: reagent.quantity,
      currentQuantity,
      barcode: index === KANAMYCIN_STORED_INDEX ? KANAMYCIN_BARCODE : null,
      expirationDate: null,
      lowStockThreshold: null,
      molecularWeight: null,
      notes: null,
      shareable: false,
      accessAll: false,
      accessUserServerIds: [],
      accessLabGroupServerIds: [],
      notifyOnLowStock: false,
      pngBase64: null,
      metadataTableServerId: null,
      createdAtUnixMs: SEED_TIMESTAMP_MS,
      updatedAtUnixMs: SEED_TIMESTAMP_MS
    };
  });

  const reagentActions = [
    {
      id: SAMPLE_ACTION_ID,
      sourceServerId: null,
      storedReagentId: storedReagentUuid(0),
      actionType: "reserve",
      quantity: 50,
      notes: "Prepared overnight starter culture for Batch 12",
      sessionServerId: null,
      stepServerId: null,
      stepReagentServerId: null,
      createdAtUnixMs: SEED_TIMESTAMP_MS + 60000
    }
  ];

  const stepReagents = [];
  const stepIdsByPair = new Map();
  const sections = demo.sections.map((section, sectionIndex) => {
    const steps = section.steps.map((step, stepIndex) => {
      const id = stepUuid(sectionIndex, stepIndex);
      const pairKey = `${sectionIndex}:${stepIndex}`;
      stepIdsByPair.set(pairKey, id);
      const rawDescription = Object.hasOwn(templateSteps, pairKey)
        ? templateSteps[pairKey]
        : step.description;
      const compiledDescription = rawDescription.replace(
        REAGENT_MARKUP,
        (_full, name, scalableAttr, prefix, amount, unit, suffix) => {
          const quantity = Number(amount);
          if (!Number.isFinite(quantity)) {
            throw new Error(`Invalid reagent quantity ${amount} for ${name} at ${pairKey}`);
          }
          const scalable = Boolean(scalableAttr);
          const key = `${name.toLowerCase()}\0${unit.toLowerCase()}`;
          let reagentIndex = reagentIndexByKey.get(key);
          if (reagentIndex === undefined) {
            reagentIndex = reagents.length;
            reagents.push({
              id: reagentUuid(reagentIndex),
              sourceServerId: null,
              name,
              unit,
              createdAtUnixMs: SEED_TIMESTAMP_MS,
              updatedAtUnixMs: SEED_TIMESTAMP_MS
            });
            reagentIndexByKey.set(key, reagentIndex);
          }
          const stepReagentId = stepReagentUuid(stepReagents.length);
          stepReagents.push({
            id: stepReagentId,
            sourceServerId: null,
            stepId: id,
            reagentId: reagents[reagentIndex].id,
            quantity,
            scalable,
            scalableFactor: 1.0
          });
          let replacedSuffix = suffix;
          const lowerSuffix = suffix.toLowerCase();
          const lowerName = name.toLowerCase();
          const namePos = lowerSuffix.indexOf(lowerName);
          if (namePos !== -1) {
            replacedSuffix =
              suffix.slice(0, namePos) +
              `%${stepReagentId}.name%` +
              suffix.slice(namePos + name.length);
          }
          const quantityField = scalable ? "scaled_quantity" : "quantity";
          return `${prefix}%${stepReagentId}.${quantityField}% %${stepReagentId}.unit%${replacedSuffix}`;
        }
      );
      if (compiledDescription.includes("<cupcake-reagent")) {
        throw new Error(`Unparsed cupcake-reagent tag remaining in step ${pairKey}`);
      }
      return {
        id,
        sourceServerId: null,
        description: compiledDescription,
        order: stepIndex,
        durationSeconds: step.duration > 0 ? step.duration : null
      };
    });
    const timed = steps.map((s) => s.durationSeconds).filter((d) => d !== null);
    const totalDuration = timed.length > 0 ? timed.reduce((sum, d) => sum + d, 0) : null;
    return {
      id: sectionUuid(sectionIndex),
      sourceServerId: null,
      description: section.name,
      order: sectionIndex,
      durationSeconds: totalDuration,
      steps
    };
  });

  const protocols = [
    {
      id: PROTOCOL_ID,
      title: demo.protocolTitle,
      description: null,
      enabled: true,
      isLocallyAuthored: true,
      createdAtUnixMs: SEED_TIMESTAMP_MS,
      updatedAtUnixMs: SEED_TIMESTAMP_MS,
      source: {
        serverId: null,
        ownerServerId: null,
        editorServerIds: [],
        viewerServerIds: []
      },
      sections
    }
  ];

  const sessions = [
    {
      id: SESSION_ID,
      name: demo.sessionName,
      enabled: true,
      isRunning: true,
      isLocallyAuthored: true,
      status: "active",
      createdAtUnixMs: SEED_TIMESTAMP_MS + 120000,
      protocolIds: [PROTOCOL_ID],
      source: {
        serverId: null,
        uniqueId: null,
        protocolServerIds: [],
        projectServerIds: null,
        ownerServerId: null,
        editorServerIds: [],
        viewerServerIds: []
      }
    }
  ];

  const step00 = stepIdsByPair.get("0:0");
  const step01 = stepIdsByPair.get("0:1");

  const annotations = [
    {
      id: TEXT_ANNOTATION_ID,
      sourceServerId: null,
      sessionId: SESSION_ID,
      stepId: step00,
      annotationType: "text",
      text: "Inoculated 300 mL LB medium with 50 mg/L kanamycin from a single BL21(DE3) colony.",
      order: 0,
      scratched: false,
      createdAtUnixMs: SEED_TIMESTAMP_MS + 180000,
      transcription: null,
      language: null,
      translation: null,
      sourceInstrumentUsageId: null,
      attachment: null
    },
    {
      id: IMAGE_ANNOTATION_ID,
      sourceServerId: null,
      sessionId: SESSION_ID,
      stepId: step00,
      annotationType: "image",
      text: "Colony plate before inoculation",
      order: 1,
      scratched: false,
      createdAtUnixMs: SEED_TIMESTAMP_MS + 240000,
      transcription: null,
      language: null,
      translation: null,
      sourceInstrumentUsageId: null,
      attachment: {
        id: IMAGE_ANNOTATION_ID,
        origin: "pendingLocal",
        fileExtension: "png"
      }
    },
    {
      id: AUDIO_ANNOTATION_ID,
      sourceServerId: null,
      sessionId: SESSION_ID,
      stepId: step01,
      annotationType: "audio",
      text: "Incubation check note",
      order: 0,
      scratched: false,
      createdAtUnixMs: SEED_TIMESTAMP_MS + 300000,
      transcription: "Culture reached OD600 of 0.8 after four hours at 37 degrees Celsius.",
      language: "en",
      translation: null,
      sourceInstrumentUsageId: null,
      attachment: {
        id: AUDIO_ANNOTATION_ID,
        origin: "pendingLocal",
        fileExtension: "m4a"
      }
    }
  ];

  const timeKeepers = [
    {
      id: TIME_KEEPER_ID,
      sourceServerId: null,
      sessionId: SESSION_ID,
      stepId: step01,
      started: false,
      startTimeIso: "2026-12-13T12:05:00Z",
      currentDurationSeconds: 10800,
      originalDurationSeconds: 14400
    }
  ];

  const projects = [
    {
      id: PROJECT_ID,
      sourceServerId: null,
      name: demo.projectName,
      description: demo.projectDescription,
      createdAtUnixMs: SEED_TIMESTAMP_MS,
      updatedAtUnixMs: SEED_TIMESTAMP_MS
    }
  ];

  const instrumentJobs = [
    {
      id: JOB_ID,
      sourceServerId: null,
      jobName: demo.qcJobName,
      jobType: "analysis",
      status: "draft",
      projectId: PROJECT_ID,
      projectServerId: null,
      instrumentId: null,
      instrumentServerId: null,
      labGroupId: null,
      labGroupServerId: null,
      labGroupName: null,
      submittedAt: null,
      completedAt: null,
      metadataTableServerId: METADATA_TABLE_SERVER_ID,
      metadataTableName: METADATA_TABLE_NAME,
      staffServerIds: [],
      staffUsernames: [],
      canEditStaffOnlyColumns: false,
      funder: null,
      costCenter: null,
      ownerServerId: null,
      ownerUsername: null,
      isLocallyAuthored: true,
      createdAtUnixMs: SEED_TIMESTAMP_MS + 360000,
      updatedAtUnixMs: SEED_TIMESTAMP_MS + 360000
    }
  ];

  const metadataColumn = (position, name, type, value, ontologyType) => ({
    id: `66666666-0001-4000-8000-00000000000${position + 1}`,
    sourceServerId: null,
    localTempColumnId: String(-900000300 - position),
    name,
    displayName: null,
    type,
    columnPosition: position,
    value,
    notApplicable: false,
    notAvailable: false,
    mandatory: true,
    hidden: false,
    readonly: false,
    ontologyType,
    staffOnly: false,
    modifiers: []
  });
  const metadataTables = [
    {
      id: METADATA_TABLE_ID,
      sourceServerId: METADATA_TABLE_SERVER_ID,
      cacheKey: null,
      name: METADATA_TABLE_NAME,
      description: "Sample metadata for the Rab10 QC run.",
      sampleCount: 3,
      version: "1.0",
      ownerUsername: null,
      labGroupName: null,
      isPublished: false,
      canEdit: true,
      instrumentJobId: JOB_ID,
      sessionAnnotationId: null,
      columns: [
        metadataColumn(0, "source name", "special", "Rab10 QC", null),
        metadataColumn(1, "characteristics[organism]", "characteristics", null, "species"),
        metadataColumn(2, "characteristics[organism part]", "characteristics", "not applicable", "tissue"),
        metadataColumn(3, "assay name", "special", "run 1", null)
      ]
    }
  ];

  return {
    projects,
    storage_objects: storageObjects,
    reagents,
    stored_reagents: storedReagents,
    reagent_actions: reagentActions,
    instruments,
    instrument_jobs: instrumentJobs,
    metadata_tables: metadataTables,
    protocols,
    step_reagents: stepReagents,
    sessions,
    annotations,
    time_keepers: timeKeepers
  };
}

function buildPayloadBuffer(tables, payloadLib, recordsDir) {
  fs.mkdirSync(recordsDir, { recursive: true });

  const sources = [];
  for (const [tableName, rows] of Object.entries(tables)) {
    const encoded = encodeNdjson(rows);
    fs.writeFileSync(path.join(recordsDir, `${tableName}.ndjson`), encoded);
    sources.push({ kind: "records", identifier: tableName, data: encoded });
  }

  const attachmentsDir = path.join(SEED_DIR, "attachments");
  const attachmentSpecs = [
    { id: IMAGE_ANNOTATION_ID, filename: `${IMAGE_ANNOTATION_ID}.png` },
    { id: AUDIO_ANNOTATION_ID, filename: `${AUDIO_ANNOTATION_ID}.m4a` }
  ];
  let totalAttachmentBytes = 0;
  for (const spec of attachmentSpecs) {
    const data = fs.readFileSync(path.join(attachmentsDir, spec.filename));
    totalAttachmentBytes += data.length;
    sources.push({ kind: "attachment", identifier: spec.id, data });
  }
  if (totalAttachmentBytes >= 500 * 1024) {
    throw new Error(`Attachments exceed 500 KB budget: ${totalAttachmentBytes} bytes`);
  }

  const metadata = {
    platform: "apple",
    appVersion: "tutorial-seed-v1",
    schemaVersion: "1",
    excludedAttachments: []
  };
  return payloadLib.packPayload(metadata, sources);
}

function writeV1Bundle(targetDir, backupBuffer, tutorialFiles, index) {
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, "tutorial-seed-v1.cupcakebackup"), backupBuffer);
  const targetTutorialsDir = path.join(targetDir, "tutorials");
  fs.mkdirSync(targetTutorialsDir, { recursive: true });
  fs.writeFileSync(path.join(targetTutorialsDir, "index.json"), JSON.stringify(index, null, 2) + "\n");
  fs.copyFileSync(
    path.join(SEED_DIR, "source", "legacy-progress-v1.json"),
    path.join(targetTutorialsDir, "legacy-progress-v1.json")
  );
  for (const file of tutorialFiles) {
    fs.writeFileSync(path.join(targetTutorialsDir, file.name), file.raw, "utf8");
  }
}

function writeV2TargetBundle(
  targetDir,
  targetId,
  backupBuffer,
  seedVersion,
  seedSHA256,
  tutorialFiles,
  translations,
  contract
) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, "tutorial-seed-v1.cupcakebackup"), backupBuffer);
  const targetTutorialsDir = path.join(targetDir, "tutorials");
  fs.mkdirSync(targetTutorialsDir, { recursive: true });
  fs.copyFileSync(
    path.join(SEED_DIR, "source", "legacy-progress-v1.json"),
    path.join(targetTutorialsDir, "legacy-progress-v1.json")
  );

  const builtIds = [];
  for (const file of tutorialFiles) {
    const resolved = resolveTutorialForTarget(file.parsed, targetId, contract, null);
    if (!resolved) {
      continue;
    }
    validateBuiltTutorial(resolved, contract);
    builtIds.push(resolved.id);
    fs.writeFileSync(
      path.join(targetTutorialsDir, file.name),
      JSON.stringify(resolved, null, 2) + "\n",
      "utf8"
    );
  }

  const languages = ["en"];
  for (const [lang, pack] of translations.entries()) {
    const localeDir = path.join(targetTutorialsDir, "locales", lang);
    let wroteAny = false;
    for (const file of tutorialFiles) {
      const overlay = pack.overlays.get(file.id);
      if (!overlay) {
        continue;
      }
      const resolved = resolveTutorialForTarget(file.parsed, targetId, contract, overlay);
      if (!resolved) {
        continue;
      }
      validateBuiltTutorial(resolved, contract);
      if (!wroteAny) {
        fs.mkdirSync(localeDir, { recursive: true });
        wroteAny = true;
      }
      fs.writeFileSync(
        path.join(localeDir, file.name),
        JSON.stringify(resolved, null, 2) + "\n",
        "utf8"
      );
    }
    if (wroteAny) {
      if (pack.tokenFallbacks) {
        const localized = {};
        for (const [tokenName, byTarget] of Object.entries(pack.tokenFallbacks)) {
          if (typeof byTarget?.[targetId] === "string") {
            localized[tokenName] = byTarget[targetId];
          }
        }
        if (Object.keys(localized).length > 0) {
          fs.writeFileSync(
            path.join(localeDir, "tokens.json"),
            JSON.stringify(localized, null, 2) + "\n",
            "utf8"
          );
        }
      }
      languages.push(lang);
    }
  }

  const tokenFallbacks = {};
  for (const [tokenName, tokenDef] of Object.entries(contract.capabilities.tokens ?? {})) {
    tokenFallbacks[tokenName] = tokenDef.fallback[targetId];
  }

  const indexV2 = {
    version: 2,
    target: targetId,
    language: "en",
    languages,
    tutorials: builtIds,
    seedVersion,
    seedSHA256,
    tokenFallbacks
  };
  fs.writeFileSync(
    path.join(targetTutorialsDir, "index.json"),
    JSON.stringify(indexV2, null, 2) + "\n",
    "utf8"
  );
  return builtIds;
}

function writeTestContract(targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const name of ["screens", "anchors", "fields"]) {
    fs.copyFileSync(
      path.join(CONTRACT_DIR, `${name}.json`),
      path.join(targetDir, `tutorial-contract-${name}.json`)
    );
  }
  for (const name of ["targets", "capabilities"]) {
    fs.copyFileSync(
      path.join(CONTRACT_DIR, `${name}.json`),
      path.join(targetDir, `tutorial-contract-${name}.json`)
    );
  }
}

function parseArgs(argv) {
  let outDir = process.env.CUPCAKE_TUTORIALS_OUT
    ? path.resolve(process.env.CUPCAKE_TUTORIALS_OUT)
    : path.join(REPO_ROOT, "dist");
  let existingSeed = null;
  let targetFilter = null;
  let allowStaleTranslations = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out" && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    } else if (argv[i] === "--existing-seed" && argv[i + 1]) {
      existingSeed = path.resolve(argv[++i]);
    } else if (argv[i] === "--target" && argv[i + 1]) {
      targetFilter = argv[++i];
    } else if (argv[i] === "--allow-stale-translations") {
      allowStaleTranslations = true;
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  return { outDir, existingSeed, targetFilter, allowStaleTranslations };
}

async function main() {
  const { outDir, existingSeed, targetFilter, allowStaleTranslations } = parseArgs(
    process.argv.slice(2)
  );
  if (!fs.existsSync(path.join(FORMAT_REPO, "tools", "lib"))) {
    throw new Error(`cupcake-portable-format not found at ${FORMAT_REPO}`);
  }
  const contract = loadContracts();
  validateContracts(contract);

  const allTargetIds = Object.keys(contract.targets.targets);
  if (targetFilter && !allTargetIds.includes(targetFilter)) {
    throw new Error(`Unknown --target ${targetFilter}. Expected one of: ${allTargetIds.join(", ")}`);
  }
  const selectedTargets = targetFilter ? [targetFilter] : allTargetIds;

  const { payload, envelope, validator } = await importFormatLibs();
  const schemasDir = path.join(FORMAT_REPO, "schemas", "v1");
  const schemas = validator.loadV1Schemas(schemasDir);

  const demo = JSON.parse(
    fs.readFileSync(path.join(SEED_DIR, "source", "rab10-demo.json"), "utf8")
  );
  const templateSteps = JSON.parse(
    fs.readFileSync(path.join(SEED_DIR, "source", "rab10-template-steps.json"), "utf8")
  );
  const tutorialFiles = validateTutorials(TUTORIALS_DIR, contract.topics);
  const translations = loadTranslations(tutorialFiles, contract, {
    allowStale: allowStaleTranslations
  });

  const { seedVersion } = JSON.parse(
    fs.readFileSync(path.join(SEED_DIR, "source", "seed-version.json"), "utf8")
  );
  if (!Number.isSafeInteger(seedVersion) || seedVersion < 1) {
    throw new Error("seedVersion must be a positive integer");
  }

  const tables = buildTables(demo, templateSteps, validator.deterministicUuidV3);
  for (const tutorial of tutorialFiles) {
    validateTutorialV2(tutorial.parsed, tables, contract);
  }
  const payloadBuffer = buildPayloadBuffer(tables, payload, path.join(outDir, "records"));
  const { manifest, files } = payload.unpackPayload(payloadBuffer);
  const summary = validator.validateNotebookV1(manifest, files, schemas);

  let encrypted;
  if (existingSeed && fs.existsSync(existingSeed)) {
    const candidate = fs.readFileSync(existingSeed);
    let matches = false;
    try {
      const decryptedCandidate = envelope.decryptEnvelope(candidate, PASSPHRASE);
      matches = decryptedCandidate.equals(payloadBuffer);
    } catch {
      matches = false;
    }
    encrypted = matches ? candidate : envelope.encryptEnvelope(payloadBuffer, PASSPHRASE);
  } else {
    encrypted = envelope.encryptEnvelope(payloadBuffer, PASSPHRASE);
  }
  const roundTripped = envelope.decryptEnvelope(encrypted, PASSPHRASE);
  if (!roundTripped.equals(payloadBuffer)) {
    throw new Error("Decrypted envelope did not match original payload");
  }

  const seedSHA256 = payload.sha256Hex(encrypted);
  const indexV1 = {
    version: 1,
    tutorials: tutorialFiles.map(({ id }) => id),
    seedVersion,
    seedSHA256
  };
  writeV1Bundle(path.join(outDir, "bundle"), encrypted, tutorialFiles, indexV1);
  writeTestContract(path.join(outDir, "contract"));

  const targetCounts = {};
  for (const targetId of selectedTargets) {
    const builtIds = writeV2TargetBundle(
      path.join(outDir, targetId),
      targetId,
      encrypted,
      seedVersion,
      seedSHA256,
      tutorialFiles,
      translations,
      contract
    );
    targetCounts[targetId] = builtIds.length;
  }

  const payloadSha256 = payload.sha256Hex(payloadBuffer);
  console.log("Built tutorial-seed-v1.cupcakebackup successfully.");
  console.log(`Output directory: ${outDir}`);
  console.log(`Payload bytes: ${payloadBuffer.length}`);
  console.log(`Payload sha256: ${payloadSha256}`);
  console.log(`Encrypted bytes: ${encrypted.length}`);
  console.log(`Record counts: ${JSON.stringify(summary.recordCounts)}`);
  console.log(`Attachments: ${summary.attachmentIds.join(", ")}`);
  console.log(`Targets built: ${JSON.stringify(targetCounts)}`);
  console.log(`Tutorials written: ${tutorialFiles.map((f) => f.name).join(", ")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
