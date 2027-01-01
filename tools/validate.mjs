import fs from "node:fs";
import {
  collectConditionLeaves,
  simplifyConditionForTarget,
  targetsSatisfyingCondition,
  validateCondition
} from "./lib/conditions.mjs";
import { extractTokens } from "./lib/resolver.mjs";

const owns = Object.hasOwn;
const BCP47_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ALLOWED_COMPLETION_KINDS = new Set([
  "screenVisible",
  "recordExists",
  "recordCount",
  "fieldEquals",
  "manual"
]);
const ALLOWED_VARIANT_KEYS = new Set([
  "id",
  "when",
  "title",
  "body",
  "anchor",
  "fallbackAnchor",
  "completion"
]);
const VARIANT_OVERRIDE_KEYS = ["title", "body", "anchor", "fallbackAnchor", "completion"];

function readContract(name) {
  return JSON.parse(fs.readFileSync(new URL(`../contract/${name}.json`, import.meta.url), "utf8"));
}

export function loadContracts() {
  return {
    screens: readContract("screens"),
    fields: readContract("fields"),
    anchors: readContract("anchors"),
    topics: readContract("topics"),
    targets: readContract("targets"),
    capabilities: readContract("capabilities")
  };
}

const defaultContracts = loadContracts();

export function validateContracts(contract = defaultContracts) {
  const { targets, capabilities, anchors } = contract;
  if (targets.version !== 2) {
    throw new Error(`Unsupported targets contract version: ${targets.version}`);
  }
  if (capabilities.version !== 2) {
    throw new Error(`Unsupported capabilities contract version: ${capabilities.version}`);
  }
  const platforms = new Set(targets.platforms);
  for (const platform of platforms) {
    if (!owns(anchors, platform)) {
      throw new Error(`anchors.json is missing platform ${platform}`);
    }
  }
  const staticCaps = Object.entries(capabilities.capabilities)
    .filter(([, def]) => def.kind === "static")
    .map(([name]) => name);
  const runtimeCaps = new Set(
    Object.entries(capabilities.capabilities)
      .filter(([, def]) => def.kind === "runtime")
      .map(([name]) => name)
  );
  const targetIds = Object.keys(targets.targets);
  if (targetIds.length === 0) {
    throw new Error("targets.json must declare at least one target");
  }
  for (const [targetId, targetDef] of Object.entries(targets.targets)) {
    if (!platforms.has(targetDef.platform)) {
      throw new Error(`Target ${targetId} has undeclared platform ${targetDef.platform}`);
    }
    for (const capName of staticCaps) {
      if (typeof targetDef.capabilities[capName] !== "boolean") {
        throw new Error(`Target ${targetId} is missing boolean static capability ${capName}`);
      }
    }
    for (const capName of Object.keys(targetDef.capabilities)) {
      if (runtimeCaps.has(capName)) {
        throw new Error(`Target ${targetId} must not declare runtime capability ${capName}`);
      }
      if (!owns(capabilities.capabilities, capName)) {
        throw new Error(`Target ${targetId} declares unknown capability ${capName}`);
      }
    }
  }
  for (const [tokenName, tokenDef] of Object.entries(capabilities.tokens ?? {})) {
    if (tokenDef.valueKind !== "string" && tokenDef.valueKind !== "list") {
      throw new Error(`Token ${tokenName} has invalid valueKind ${tokenDef.valueKind}`);
    }
    for (const targetId of targetIds) {
      if (typeof tokenDef.fallback?.[targetId] !== "string" || !tokenDef.fallback[targetId].trim()) {
        throw new Error(`Token ${tokenName} is missing fallback for target ${targetId}`);
      }
    }
  }
}

function buildRecordIds(tables) {
  const sections = tables.protocols.flatMap(({ sections }) => sections);
  const steps = sections.flatMap(({ steps }) => steps);
  const records = { ...tables, sections, steps };
  return new Map(
    Object.entries(records).map(([entity, rows]) => [
      entity,
      new Set(
        rows.map((row) =>
          entity === "storage_objects" || entity === "instruments" ? row.sourceServerId : row.id
        )
      )
    ])
  );
}

function validateTokensInString(text, label, tokenDefs, fail) {
  let found;
  try {
    found = extractTokens(text);
  } catch (err) {
    fail(`${label}: ${err.message}`);
  }
  for (const tokenName of found) {
    if (!owns(tokenDefs, tokenName)) {
      fail(`${label}: undeclared token {{${tokenName}}}`);
    }
  }
}

function validateAnchorForPlatform(anchor, platform, anchors, requireReference, fail) {
  if (anchor === undefined || anchor === null) {
    return;
  }
  if (typeof anchor !== "string") {
    fail(`invalid ${platform} anchor`);
  }
  const declarations = anchors[platform];
  if (owns(declarations, anchor) && declarations[anchor] === null) {
    return;
  }
  const pattern = Object.keys(declarations).find(
    (name) => declarations[name] && anchor.startsWith(name.split("{")[0])
  );
  if (!pattern) {
    fail(`unknown ${platform} anchor ${anchor}`);
  }
  requireReference(declarations[pattern], anchor.slice(pattern.indexOf("{")));
}

function validateCompletion(condition, screens, fields, requireReference, requireValue, fail) {
  if (!condition || typeof condition !== "object" || !ALLOWED_COMPLETION_KINDS.has(condition.kind)) {
    fail("unknown completion kind");
  }
  if (condition.kind === "manual") {
    return;
  }
  if (condition.kind === "screenVisible") {
    const screen = condition.screen;
    if (typeof screen !== "string") fail("screen must be a string");
    const [name, id, extra] = screen.split(":");
    if (!owns(screens, name) || extra !== undefined) fail(`unknown screen ${screen}`);
    if (screens[name]) requireReference(screens[name], id);
    else if (id !== undefined) fail(`screen ${name} does not take an ID`);
    return;
  }
  const entity = condition.entity;
  if (!owns(fields, entity)) fail(`unknown entity ${entity}`);
  const fieldType = (field) => {
    if (!owns(fields[entity], field)) fail(`unknown field ${entity}.${field}`);
    return fields[entity][field];
  };
  if (condition.kind === "fieldEquals") {
    requireReference(entity, condition.id);
    const type = fieldType(condition.field);
    if (Array.isArray(type)) fail(`equals is unsupported for ${condition.field}`);
    requireValue(type, condition.value);
    return;
  }
  if (
    condition.kind === "recordCount" &&
    (!Number.isSafeInteger(condition.delta) || condition.delta < 1)
  ) {
    fail("recordCount delta must be a positive integer");
  }
  const where = condition.where ?? {};
  if (typeof where !== "object" || Array.isArray(where)) fail("where must be an object");
  for (const [field, predicate] of Object.entries(where)) {
    const type = fieldType(field);
    if (!predicate || typeof predicate !== "object" || Object.keys(predicate).length !== 1) {
      fail(`expected one predicate operator for ${field}`);
    }
    const [[operator, value]] = Object.entries(predicate);
    if (operator === "notNull") requireValue("boolean", value);
    else if (operator === "contains" && Array.isArray(type)) requireValue(type[0], value);
    else if (operator === "equals" && !Array.isArray(type)) requireValue(type, value);
    else fail(`unsupported predicate ${operator} for ${field}`);
  }
}

export function validateTutorialV2(tutorial, tables, contract = defaultContracts) {
  const { screens, fields, anchors, targets, capabilities } = contract;
  const tokenDefs = capabilities.tokens ?? {};
  const ids = buildRecordIds(tables);
  const tutorialFail = (reason) => {
    throw new Error(`Tutorial ${tutorial.id}: ${reason}`);
  };

  if (tutorial.language !== undefined) {
    if (typeof tutorial.language !== "string" || !BCP47_PATTERN.test(tutorial.language)) {
      tutorialFail(`invalid language tag ${JSON.stringify(tutorial.language)}`);
    }
  }
  if (typeof tutorial.title === "string") {
    validateTokensInString(tutorial.title, "title", tokenDefs, tutorialFail);
  }
  if (typeof tutorial.summary === "string") {
    validateTokensInString(tutorial.summary, "summary", tokenDefs, tutorialFail);
  }

  let tutorialTargets = Object.keys(targets.targets);
  if (tutorial.requires !== undefined) {
    try {
      validateCondition(tutorial.requires, contract);
    } catch (err) {
      tutorialFail(`invalid requires: ${err.message}`);
    }
    tutorialTargets = targetsSatisfyingCondition(tutorial.requires, contract);
    if (tutorialTargets.length === 0) {
      tutorialFail("requires condition is always false for every target");
    }
  }

  for (const step of tutorial.steps) {
    const fail = (reason) => {
      throw new Error(`Tutorial ${tutorial.id} step ${step.id}: ${reason}`);
    };
    const requireReference = (entity, value) => {
      if (typeof value !== "string" || !ids.get(entity)?.has(value.toLowerCase())) {
        fail(`unknown ${entity} reference ${JSON.stringify(value)}`);
      }
    };
    const requireValue = (type, value) => {
      if (["string", "boolean", "number"].includes(type)) {
        if (typeof value !== type) fail(`expected ${type}, got ${JSON.stringify(value)}`);
      } else {
        requireReference(type, value);
      }
    };

    if (typeof step.title === "string") {
      validateTokensInString(step.title, "title", tokenDefs, fail);
    }
    if (typeof step.body === "string") {
      validateTokensInString(step.body, "body", tokenDefs, fail);
    }

    let stepTargets = tutorialTargets;
    if (step.when !== undefined) {
      try {
        validateCondition(step.when, contract);
      } catch (err) {
        fail(`invalid when: ${err.message}`);
      }
      const combined =
        tutorial.requires !== undefined ? { all: [tutorial.requires, step.when] } : step.when;
      stepTargets = targetsSatisfyingCondition(combined, contract);
      if (stepTargets.length === 0) {
        fail("when condition is always false for every target");
      }
    }

    const overrides = step.anchorOverrides ?? {};
    if (typeof overrides !== "object" || Array.isArray(overrides)) fail("invalid anchorOverrides");
    for (const platform of Object.keys(overrides)) {
      if (!owns(anchors, platform)) fail(`unknown anchor platform ${platform}`);
      if (typeof overrides[platform] !== "string") fail(`invalid ${platform} anchor override`);
    }
    const bodyOverrides = step.bodyOverrides ?? {};
    if (typeof bodyOverrides !== "object" || Array.isArray(bodyOverrides)) {
      fail("invalid bodyOverrides");
    }
    for (const platform of Object.keys(bodyOverrides)) {
      if (!owns(anchors, platform)) fail(`unknown body platform ${platform}`);
      if (typeof bodyOverrides[platform] !== "string" || !bodyOverrides[platform].trim()) {
        fail(`invalid ${platform} body override`);
      }
      validateTokensInString(bodyOverrides[platform], `bodyOverrides.${platform}`, tokenDefs, fail);
    }

    const isFieldShadowedOnTarget = (fieldName, targetId) => {
      if (!Array.isArray(step.variants)) {
        return false;
      }
      let sawRuntimeBeforeShadow = false;
      for (const variant of step.variants) {
        if (!variant || typeof variant !== "object" || variant.when === undefined) {
          continue;
        }
        let simplified;
        try {
          simplified = simplifyConditionForTarget(variant.when, targetId, contract);
        } catch {
          continue;
        }
        if (simplified === false) {
          continue;
        }
        if (simplified === true) {
          return owns(variant, fieldName) && !sawRuntimeBeforeShadow;
        }
        if (!owns(variant, fieldName)) {
          sawRuntimeBeforeShadow = true;
        }
      }
      return false;
    };

    for (const targetId of stepTargets) {
      const platform = targets.targets[targetId].platform;
      if (!isFieldShadowedOnTarget("anchor", targetId)) {
        const anchor = overrides[platform] ?? step.anchor;
        validateAnchorForPlatform(anchor, platform, anchors, requireReference, fail);
      }
      if (!isFieldShadowedOnTarget("fallbackAnchor", targetId)) {
        validateAnchorForPlatform(step.fallbackAnchor, platform, anchors, requireReference, fail);
      }
    }

    validateCompletion(step.completion, screens, fields, requireReference, requireValue, fail);

    if (step.variants !== undefined) {
      if (!Array.isArray(step.variants) || step.variants.length === 0) {
        fail("variants must be a non-empty array");
      }
      const seenVariantIds = new Set();
      for (let i = 0; i < step.variants.length; i += 1) {
        const variant = step.variants[i];
        if (!variant || typeof variant !== "object" || Array.isArray(variant)) {
          fail(`variant[${i}] must be an object`);
        }
        for (const key of Object.keys(variant)) {
          if (!ALLOWED_VARIANT_KEYS.has(key)) {
            fail(`variant[${i}] has unsupported field ${key}`);
          }
        }
        if (variant.id !== undefined) {
          if (typeof variant.id !== "string" || !SLUG_PATTERN.test(variant.id)) {
            fail(`variant[${i}] has invalid id ${JSON.stringify(variant.id)}`);
          }
          if (seenVariantIds.has(variant.id)) {
            fail(`duplicate variant id ${variant.id}`);
          }
          seenVariantIds.add(variant.id);
        }
        if (variant.when === undefined) {
          fail(`variant[${i}] is missing when condition`);
        }
        try {
          validateCondition(variant.when, contract);
        } catch (err) {
          fail(`variant[${i}] invalid when: ${err.message}`);
        }
        const combinedVariant = {
          all: [
            ...(tutorial.requires !== undefined ? [tutorial.requires] : []),
            ...(step.when !== undefined ? [step.when] : []),
            variant.when
          ]
        };
        const variantTargets = targetsSatisfyingCondition(combinedVariant, contract);
        if (variantTargets.length === 0) {
          fail(`variant[${i}] when condition is always false for every target`);
        }
        if (!VARIANT_OVERRIDE_KEYS.some((key) => owns(variant, key))) {
          fail(`variant[${i}] must override at least one field`);
        }
        if ((owns(variant, "title") || owns(variant, "body")) && variant.id === undefined) {
          fail(`variant[${i}] overrides text and must declare an id`);
        }
        if (owns(variant, "title")) {
          if (typeof variant.title !== "string" || !variant.title.trim()) {
            fail(`variant[${i}] title must be a non-empty string`);
          }
          validateTokensInString(variant.title, `variant[${i}].title`, tokenDefs, fail);
        }
        if (owns(variant, "body")) {
          if (typeof variant.body !== "string" || !variant.body.trim()) {
            fail(`variant[${i}] body must be a non-empty string`);
          }
          validateTokensInString(variant.body, `variant[${i}].body`, tokenDefs, fail);
        }
        const variantPlatforms = new Set(
          variantTargets.map((targetId) => targets.targets[targetId].platform)
        );
        if (owns(variant, "anchor") && variant.anchor !== null) {
          for (const platform of variantPlatforms) {
            validateAnchorForPlatform(variant.anchor, platform, anchors, requireReference, fail);
          }
        }
        if (owns(variant, "fallbackAnchor") && variant.fallbackAnchor !== null) {
          for (const platform of variantPlatforms) {
            validateAnchorForPlatform(
              variant.fallbackAnchor,
              platform,
              anchors,
              requireReference,
              fail
            );
          }
        }
        if (owns(variant, "completion")) {
          validateCompletion(
            variant.completion,
            screens,
            fields,
            requireReference,
            requireValue,
            fail
          );
        }
      }
    }
  }
}

export function validateBuiltTutorial(tutorial, contract = defaultContracts) {
  const fail = (reason) => {
    throw new Error(`Built tutorial ${tutorial.id}: ${reason}`);
  };
  if (tutorial.requires !== undefined) {
    try {
      validateCondition(tutorial.requires, contract, { runtimeOnly: true });
    } catch (err) {
      fail(`invalid runtime requires: ${err.message}`);
    }
  }
  for (const step of tutorial.steps) {
    if (step.anchorOverrides !== undefined || step.bodyOverrides !== undefined) {
      fail(`step ${step.id} still contains legacy v1 overrides`);
    }
    if (step.when !== undefined) {
      try {
        validateCondition(step.when, contract, { runtimeOnly: true });
      } catch (err) {
        fail(`step ${step.id} invalid runtime when: ${err.message}`);
      }
    }
    if (Array.isArray(step.variants)) {
      for (let i = 0; i < step.variants.length; i += 1) {
        try {
          validateCondition(step.variants[i].when, contract, { runtimeOnly: true });
        } catch (err) {
          fail(`step ${step.id} variant[${i}] invalid runtime when: ${err.message}`);
        }
        const { staticLeaves } = collectConditionLeaves(step.variants[i].when, contract);
        if (staticLeaves.size > 0) {
          fail(`step ${step.id} variant[${i}] retains static condition`);
        }
      }
    }
  }
}

export function validateTranslation(translation, sourceTutorial, contract = defaultContracts) {
  const tokenDefs = contract.capabilities.tokens ?? {};
  const fail = (reason) => {
    throw new Error(
      `Translation ${translation?.language ?? "?"}/${translation?.tutorialId ?? "?"}: ${reason}`
    );
  };
  if (!translation || typeof translation !== "object" || Array.isArray(translation)) {
    fail("translation must be an object");
  }
  if (typeof translation.language !== "string" || !BCP47_PATTERN.test(translation.language)) {
    fail(`invalid language tag ${JSON.stringify(translation.language)}`);
  }
  if (translation.tutorialId !== sourceTutorial.id) {
    fail(`tutorialId ${translation.tutorialId} does not match ${sourceTutorial.id}`);
  }
  if (!Number.isSafeInteger(translation.sourceVersion) || translation.sourceVersion < 1) {
    fail(`invalid sourceVersion ${translation.sourceVersion}`);
  }
  if (translation.sourceVersion !== sourceTutorial.version) {
    fail(
      `sourceVersion ${translation.sourceVersion} does not match tutorial version ${sourceTutorial.version}`
    );
  }
  if (typeof translation.title !== "string" || !translation.title.trim()) {
    fail("missing translated title");
  }
  if (typeof translation.summary !== "string" || !translation.summary.trim()) {
    fail("missing translated summary");
  }
  validateTokensInString(translation.title, "title", tokenDefs, fail);
  validateTokensInString(translation.summary, "summary", tokenDefs, fail);
  if (!translation.steps || typeof translation.steps !== "object" || Array.isArray(translation.steps)) {
    fail("steps must be an object keyed by step id");
  }
  const sourceSteps = new Map(sourceTutorial.steps.map((step) => [step.id, step]));
  for (const [stepId, stepTranslation] of Object.entries(translation.steps)) {
    const sourceStep = sourceSteps.get(stepId);
    if (!sourceStep) {
      fail(`unknown step id ${stepId}`);
    }
    if (!stepTranslation || typeof stepTranslation !== "object" || Array.isArray(stepTranslation)) {
      fail(`step ${stepId} translation must be an object`);
    }
    if (typeof stepTranslation.title !== "string" || !stepTranslation.title.trim()) {
      fail(`step ${stepId} title must be a non-empty string`);
    }
    validateTokensInString(stepTranslation.title, `step ${stepId}.title`, tokenDefs, fail);
    if (typeof stepTranslation.body !== "string" || !stepTranslation.body.trim()) {
      fail(`step ${stepId} body must be a non-empty string`);
    }
    validateTokensInString(stepTranslation.body, `step ${stepId}.body`, tokenDefs, fail);
    if (owns(stepTranslation, "variants")) {
      if (
        !stepTranslation.variants ||
        typeof stepTranslation.variants !== "object" ||
        Array.isArray(stepTranslation.variants)
      ) {
        fail(`step ${stepId} variants translation must be an object`);
      }
      const sourceVariants = new Set(
        (sourceStep.variants ?? []).map((v) => v.id).filter(Boolean)
      );
      for (const [variantId, variantTranslation] of Object.entries(stepTranslation.variants)) {
        if (!sourceVariants.has(variantId)) {
          fail(`step ${stepId} unknown variant id ${variantId}`);
        }
        if (
          !variantTranslation ||
          typeof variantTranslation !== "object" ||
          Array.isArray(variantTranslation)
        ) {
          fail(`step ${stepId} variant ${variantId} translation must be an object`);
        }
        if (owns(variantTranslation, "title")) {
          if (typeof variantTranslation.title !== "string" || !variantTranslation.title.trim()) {
            fail(`step ${stepId} variant ${variantId} title must be a non-empty string`);
          }
          validateTokensInString(
            variantTranslation.title,
            `step ${stepId}.variants.${variantId}.title`,
            tokenDefs,
            fail
          );
        }
        if (owns(variantTranslation, "body")) {
          if (typeof variantTranslation.body !== "string" || !variantTranslation.body.trim()) {
            fail(`step ${stepId} variant ${variantId} body must be a non-empty string`);
          }
          validateTokensInString(
            variantTranslation.body,
            `step ${stepId}.variants.${variantId}.body`,
            tokenDefs,
            fail
          );
        }
      }
    }
  }
  for (const sourceStep of sourceTutorial.steps) {
    if (sourceStep.bodyOverrides && Object.keys(sourceStep.bodyOverrides).length > 0) {
      fail(`step ${sourceStep.id} uses legacy bodyOverrides; migrate to variants with ids before translating`);
    }
    if (!owns(translation.steps, sourceStep.id)) {
      fail(`missing translation for step ${sourceStep.id}`);
    }
    const stepTranslation = translation.steps[sourceStep.id];
    const variantTranslations = stepTranslation.variants ?? {};
    for (const variant of sourceStep.variants ?? []) {
      const needsTitle = owns(variant, "title");
      const needsBody = owns(variant, "body");
      if (!needsTitle && !needsBody) {
        continue;
      }
      if (!variant.id) {
        fail(`step ${sourceStep.id} has a text variant without an id`);
      }
      if (!owns(variantTranslations, variant.id)) {
        fail(`step ${sourceStep.id} missing translation for variant ${variant.id}`);
      }
      const vt = variantTranslations[variant.id];
      if (needsTitle && (typeof vt.title !== "string" || !vt.title.trim())) {
        fail(`step ${sourceStep.id} variant ${variant.id} missing translated title`);
      }
      if (needsBody && (typeof vt.body !== "string" || !vt.body.trim())) {
        fail(`step ${sourceStep.id} variant ${variant.id} missing translated body`);
      }
    }
  }
}

export function validateContent(tutorial, tables) {
  validateTutorialV2(tutorial, tables, defaultContracts);
}
