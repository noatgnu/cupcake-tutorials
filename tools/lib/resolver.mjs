import {
  evaluateCondition,
  simplifyConditionForTarget
} from "./conditions.mjs";

const owns = Object.hasOwn;
const TOKEN_NAME_PATTERN = /^[a-z][a-zA-Z0-9._-]*$/;
const OVERRIDE_FIELDS = ["title", "body", "anchor", "fallbackAnchor", "completion"];

export function extractTokens(text) {
  if (typeof text !== "string") {
    return [];
  }
  const tokens = [];
  let cursor = 0;
  while (cursor < text.length) {
    const open = text.indexOf("{{", cursor);
    if (open === -1) {
      break;
    }
    const close = text.indexOf("}}", open + 2);
    if (close === -1) {
      throw new Error(`Unclosed token placeholder in text: ${JSON.stringify(text)}`);
    }
    const name = text.slice(open + 2, close);
    if (!TOKEN_NAME_PATTERN.test(name)) {
      throw new Error(`Invalid token placeholder name: {{${name}}}`);
    }
    tokens.push(name);
    cursor = close + 2;
  }
  return tokens;
}

export function applyTranslationToTutorial(tutorial, translation) {
  if (!translation) {
    return structuredClone(tutorial);
  }
  if (translation.tutorialId !== tutorial.id) {
    throw new Error(
      `Translation tutorialId ${translation.tutorialId} does not match ${tutorial.id}`
    );
  }
  if (translation.sourceVersion !== tutorial.version) {
    throw new Error(
      `Translation ${translation.language}/${tutorial.id} sourceVersion ${translation.sourceVersion} does not match tutorial version ${tutorial.version}`
    );
  }
  const stepTranslations = translation.steps ?? {};
  const translated = structuredClone(tutorial);
  translated.language = translation.language;
  translated.title = translation.title;
  translated.summary = translation.summary;
  translated.steps = translated.steps.map((step) => {
    if (step.bodyOverrides && Object.keys(step.bodyOverrides).length > 0) {
      throw new Error(
        `Tutorial ${tutorial.id} step ${step.id} uses legacy bodyOverrides; migrate to variants with ids before translating`
      );
    }
    if (!owns(stepTranslations, step.id)) {
      throw new Error(
        `Translation ${translation.language}/${tutorial.id} is missing step ${step.id}`
      );
    }
    const st = stepTranslations[step.id];
    if (
      typeof st?.title !== "string" ||
      !st.title.trim() ||
      typeof st?.body !== "string" ||
      !st.body.trim()
    ) {
      throw new Error(
        `Translation ${translation.language}/${tutorial.id} step ${step.id} must provide title and body`
      );
    }
    const nextStep = { ...step, title: st.title, body: st.body };
    if (Array.isArray(step.variants)) {
      const variantTranslations = st.variants ?? {};
      nextStep.variants = step.variants.map((variant) => {
        const needsTitle = owns(variant, "title");
        const needsBody = owns(variant, "body");
        if (!needsTitle && !needsBody) {
          return variant;
        }
        if (!variant.id) {
          throw new Error(
            `Tutorial ${tutorial.id} step ${step.id} has a text variant without an id`
          );
        }
        if (!owns(variantTranslations, variant.id)) {
          throw new Error(
            `Translation ${translation.language}/${tutorial.id} step ${step.id} is missing variant ${variant.id}`
          );
        }
        const vt = variantTranslations[variant.id];
        const nextVariant = { ...variant };
        if (needsTitle) {
          if (typeof vt?.title !== "string" || !vt.title.trim()) {
            throw new Error(
              `Translation ${translation.language}/${tutorial.id} step ${step.id} variant ${variant.id} is missing title`
            );
          }
          nextVariant.title = vt.title;
        }
        if (needsBody) {
          if (typeof vt?.body !== "string" || !vt.body.trim()) {
            throw new Error(
              `Translation ${translation.language}/${tutorial.id} step ${step.id} variant ${variant.id} is missing body`
            );
          }
          nextVariant.body = vt.body;
        }
        return nextVariant;
      });
    }
    return nextStep;
  });
  return translated;
}

function lowerStepForTarget(step, targetId, contract) {
  const target = contract.targets.targets[targetId];
  const platform = target.platform;

  let simplifiedWhen;
  if (step.when !== undefined) {
    const simplified = simplifyConditionForTarget(step.when, targetId, contract);
    if (simplified === false) {
      return null;
    }
    if (simplified !== true) {
      simplifiedWhen = simplified;
    }
  }

  const base = {
    id: step.id,
    title: step.title,
    body: step.body,
    completion: structuredClone(step.completion)
  };
  if (step.anchor !== undefined) {
    base.anchor = step.anchor;
  }
  if (step.fallbackAnchor !== undefined) {
    base.fallbackAnchor = step.fallbackAnchor;
  }

  if (step.anchorOverrides && owns(step.anchorOverrides, platform)) {
    base.anchor = step.anchorOverrides[platform];
  }
  if (step.bodyOverrides && owns(step.bodyOverrides, platform)) {
    base.body = step.bodyOverrides[platform];
  }

  const keptVariants = [];
  if (Array.isArray(step.variants)) {
    for (const variant of step.variants) {
      const simplified = simplifyConditionForTarget(variant.when, targetId, contract);
      if (simplified === false) {
        continue;
      }
      if (simplified === true) {
        for (const field of OVERRIDE_FIELDS) {
          if (!owns(variant, field)) {
            continue;
          }
          for (const earlier of keptVariants) {
            if (!owns(earlier, field)) {
              if (field === "anchor" || field === "fallbackAnchor") {
                earlier[field] = owns(base, field) ? base[field] : null;
              } else {
                earlier[field] = structuredClone(base[field]);
              }
            }
          }
          if (field === "anchor" || field === "fallbackAnchor") {
            if (variant[field] === null) {
              delete base[field];
            } else {
              base[field] = variant[field];
            }
          } else {
            base[field] = structuredClone(variant[field]);
          }
        }
        break;
      }
      const nextVariant = { when: simplified };
      if (variant.id !== undefined) {
        nextVariant.id = variant.id;
      }
      for (const field of OVERRIDE_FIELDS) {
        if (owns(variant, field)) {
          nextVariant[field] = structuredClone(variant[field]);
        }
      }
      keptVariants.push(nextVariant);
    }
  }

  const result = {
    id: base.id,
    title: base.title,
    body: base.body
  };
  if (base.anchor !== undefined && base.anchor !== null) {
    result.anchor = base.anchor;
  }
  if (base.fallbackAnchor !== undefined && base.fallbackAnchor !== null) {
    result.fallbackAnchor = base.fallbackAnchor;
  }
  if (simplifiedWhen !== undefined) {
    result.when = simplifiedWhen;
  }
  if (keptVariants.length > 0) {
    result.variants = keptVariants;
  }
  result.completion = base.completion;
  return result;
}

export function resolveTutorialForTarget(tutorial, targetId, contract, translation = null) {
  const source = applyTranslationToTutorial(tutorial, translation);

  let simplifiedRequires;
  if (source.requires !== undefined) {
    const simplified = simplifyConditionForTarget(source.requires, targetId, contract);
    if (simplified === false) {
      return null;
    }
    if (simplified !== true) {
      simplifiedRequires = simplified;
    }
  }

  const steps = [];
  for (const step of source.steps) {
    const resolvedStep = lowerStepForTarget(step, targetId, contract);
    if (resolvedStep !== null) {
      steps.push(resolvedStep);
    }
  }
  if (steps.length === 0) {
    return null;
  }

  const built = {
    id: source.id,
    version: source.version,
    language: source.language ?? "en",
    title: source.title,
    summary: source.summary,
    topic: source.topic,
    estimatedMinutes: source.estimatedMinutes
  };
  if (simplifiedRequires !== undefined) {
    built.requires = simplifiedRequires;
  }
  built.steps = steps;
  return built;
}

export function resolveTutorialAtRuntime(tutorial, targetId, runtimeCapabilities, contract) {
  const target = contract.targets.targets[targetId];
  if (!target) {
    throw new Error(`Unknown target: ${targetId}`);
  }
  const platform = target.platform;
  const snapshot = { ...(runtimeCapabilities ?? {}) };

  if (tutorial.requires !== undefined) {
    if (!evaluateCondition(tutorial.requires, targetId, snapshot, contract)) {
      return null;
    }
  }

  const resolvedSteps = [];
  for (const step of tutorial.steps) {
    if (step.when !== undefined) {
      if (!evaluateCondition(step.when, targetId, snapshot, contract)) {
        continue;
      }
    }

    const resolved = {
      id: step.id,
      title: step.title,
      body: step.body,
      anchor: step.anchor ?? null,
      fallbackAnchor: step.fallbackAnchor ?? null,
      completion: structuredClone(step.completion)
    };

    if (step.anchorOverrides && owns(step.anchorOverrides, platform)) {
      resolved.anchor = step.anchorOverrides[platform];
    }
    if (step.bodyOverrides && owns(step.bodyOverrides, platform)) {
      resolved.body = step.bodyOverrides[platform];
    }

    if (Array.isArray(step.variants)) {
      for (const variant of step.variants) {
        if (evaluateCondition(variant.when, targetId, snapshot, contract)) {
          if (owns(variant, "title")) resolved.title = variant.title;
          if (owns(variant, "body")) resolved.body = variant.body;
          if (owns(variant, "anchor")) resolved.anchor = variant.anchor;
          if (owns(variant, "fallbackAnchor")) resolved.fallbackAnchor = variant.fallbackAnchor;
          if (owns(variant, "completion")) resolved.completion = structuredClone(variant.completion);
          break;
        }
      }
    }

    resolvedSteps.push(resolved);
  }

  if (resolvedSteps.length === 0) {
    return null;
  }

  return {
    id: tutorial.id,
    version: tutorial.version,
    language: tutorial.language ?? "en",
    title: tutorial.title,
    summary: tutorial.summary,
    topic: tutorial.topic,
    estimatedMinutes: tutorial.estimatedMinutes,
    steps: resolvedSteps
  };
}

export function renderTokens(text, tokenValues, targetId, contract, language = "en") {
  const tokenDefs = contract.capabilities.tokens ?? {};
  const localizedFallbacks = contract.localizedTokenFallbacks?.[language] ?? {};
  return text.replace(/\{\{([a-z][a-zA-Z0-9._-]*)\}\}/g, (_match, name) => {
    if (!owns(tokenDefs, name)) {
      throw new Error(`Undeclared token: {{${name}}}`);
    }
    const def = tokenDefs[name];
    const fallback =
      localizedFallbacks[name]?.[targetId] ??
      def.fallback?.[targetId];
    if (tokenValues && owns(tokenValues, name)) {
      const value = tokenValues[name];
      if (def.valueKind === "list" && Array.isArray(value)) {
        const cleaned = value.map((item) => String(item).trim()).filter(Boolean);
        if (cleaned.length > 0) {
          const formatter = new Intl.ListFormat(language, {
            style: "long",
            type: "conjunction"
          });
          return formatter.format(cleaned);
        }
      } else if (typeof value === "string" && value.trim().length > 0) {
        return value;
      }
    }
    if (fallback === undefined) {
      throw new Error(`Missing fallback for token {{${name}}} on target ${targetId}`);
    }
    return fallback;
  });
}
