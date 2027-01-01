const owns = Object.hasOwn;

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateCondition(condition, contract, options = {}) {
  const { runtimeOnly = false } = options;
  const { targets, capabilities } = contract;
  const capDefs = capabilities.capabilities;
  const targetDefs = targets.targets;
  const platforms = new Set(targets.platforms);

  if (typeof condition === "string") {
    if (!condition) {
      throw new Error("Condition leaf must be a non-empty string");
    }
    if (condition.startsWith("target:")) {
      const targetId = condition.slice("target:".length);
      if (!owns(targetDefs, targetId)) {
        throw new Error(`Unknown target in condition: ${targetId}`);
      }
      if (runtimeOnly) {
        throw new Error(`Runtime condition cannot reference static target ${condition}`);
      }
      return;
    }
    if (condition.startsWith("platform:")) {
      const platformId = condition.slice("platform:".length);
      if (!platforms.has(platformId)) {
        throw new Error(`Unknown platform in condition: ${platformId}`);
      }
      if (runtimeOnly) {
        throw new Error(`Runtime condition cannot reference static platform ${condition}`);
      }
      return;
    }
    if (!owns(capDefs, condition)) {
      throw new Error(`Unknown capability in condition: ${condition}`);
    }
    if (runtimeOnly && capDefs[condition].kind !== "runtime") {
      throw new Error(`Runtime condition cannot reference non-runtime capability ${condition}`);
    }
    return;
  }

  if (!isPlainObject(condition)) {
    throw new Error(`Invalid condition value: ${JSON.stringify(condition)}`);
  }

  const keys = Object.keys(condition);
  if (keys.length !== 1) {
    throw new Error(`Condition object must have exactly one operator, got ${JSON.stringify(keys)}`);
  }

  const [op] = keys;
  if (op === "all" || op === "any") {
    const items = condition[op];
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error(`Condition operator ${op} must be a non-empty array`);
    }
    for (const child of items) {
      validateCondition(child, contract, options);
    }
    return;
  }

  if (op === "not") {
    validateCondition(condition.not, contract, options);
    return;
  }

  throw new Error(`Unsupported condition operator: ${op}`);
}

export function collectConditionLeaves(condition, contract) {
  const staticLeaves = new Set();
  const runtimeLeaves = new Set();
  const capDefs = contract.capabilities.capabilities;

  function walk(node) {
    if (typeof node === "string") {
      if (node.startsWith("target:") || node.startsWith("platform:")) {
        staticLeaves.add(node);
      } else if (owns(capDefs, node) && capDefs[node].kind === "runtime") {
        runtimeLeaves.add(node);
      } else {
        staticLeaves.add(node);
      }
      return;
    }
    if (owns(node, "not")) {
      walk(node.not);
    } else if (owns(node, "all")) {
      for (const child of node.all) walk(child);
    } else if (owns(node, "any")) {
      for (const child of node.any) walk(child);
    }
  }

  walk(condition);
  return { staticLeaves, runtimeLeaves };
}

export function simplifyConditionForTarget(condition, targetId, contract) {
  const target = contract.targets.targets[targetId];
  if (!target) {
    throw new Error(`Unknown target: ${targetId}`);
  }
  const capDefs = contract.capabilities.capabilities;

  function simplify(node) {
    if (typeof node === "string") {
      if (node.startsWith("target:")) {
        return node.slice("target:".length) === targetId;
      }
      if (node.startsWith("platform:")) {
        return node.slice("platform:".length) === target.platform;
      }
      const def = capDefs[node];
      if (!def) {
        throw new Error(`Unknown capability: ${node}`);
      }
      if (def.kind === "static") {
        return Boolean(target.capabilities[node]);
      }
      return node;
    }

    if (owns(node, "not")) {
      const inner = simplify(node.not);
      if (typeof inner === "boolean") {
        return !inner;
      }
      if (isPlainObject(inner) && owns(inner, "not")) {
        return inner.not;
      }
      return { not: inner };
    }

    if (owns(node, "all")) {
      const remaining = [];
      for (const child of node.all) {
        const result = simplify(child);
        if (result === false) {
          return false;
        }
        if (result !== true) {
          remaining.push(result);
        }
      }
      if (remaining.length === 0) return true;
      if (remaining.length === 1) return remaining[0];
      return { all: remaining };
    }

    if (owns(node, "any")) {
      const remaining = [];
      for (const child of node.any) {
        const result = simplify(child);
        if (result === true) {
          return true;
        }
        if (result !== false) {
          remaining.push(result);
        }
      }
      if (remaining.length === 0) return false;
      if (remaining.length === 1) return remaining[0];
      return { any: remaining };
    }

    throw new Error(`Invalid condition node: ${JSON.stringify(node)}`);
  }

  return simplify(condition);
}

export function evaluateCondition(condition, targetId, runtimeCapabilities, contract) {
  const target = contract.targets.targets[targetId];
  if (!target) {
    throw new Error(`Unknown target: ${targetId}`);
  }
  const capDefs = contract.capabilities.capabilities;
  const runtime = runtimeCapabilities ?? {};

  function evalNode(node) {
    if (typeof node === "string") {
      if (node.startsWith("target:")) {
        return node.slice("target:".length) === targetId;
      }
      if (node.startsWith("platform:")) {
        return node.slice("platform:".length) === target.platform;
      }
      const def = capDefs[node];
      if (!def) {
        throw new Error(`Unknown capability: ${node}`);
      }
      if (def.kind === "static") {
        return Boolean(target.capabilities[node]);
      }
      return Boolean(runtime[node]);
    }

    if (owns(node, "not")) {
      return !evalNode(node.not);
    }
    if (owns(node, "all")) {
      return node.all.every(evalNode);
    }
    if (owns(node, "any")) {
      return node.any.some(evalNode);
    }
    throw new Error(`Invalid condition node: ${JSON.stringify(node)}`);
  }

  return evalNode(condition);
}

export function isConditionSatisfiableOnTarget(condition, targetId, contract) {
  const simplified = simplifyConditionForTarget(condition, targetId, contract);
  if (simplified === true) return true;
  if (simplified === false) return false;
  const { runtimeLeaves } = collectConditionLeaves(simplified, contract);
  const vars = [...runtimeLeaves];
  if (vars.length > 10) {
    return true;
  }
  const total = 1 << vars.length;
  for (let mask = 0; mask < total; mask += 1) {
    const runtime = {};
    for (let i = 0; i < vars.length; i += 1) {
      runtime[vars[i]] = Boolean((mask >> i) & 1);
    }
    if (evaluateCondition(simplified, targetId, runtime, contract)) {
      return true;
    }
  }
  return false;
}

export function targetsSatisfyingCondition(condition, contract) {
  const targetIds = Object.keys(contract.targets.targets);
  if (condition === undefined || condition === null) {
    return targetIds;
  }
  return targetIds.filter((targetId) =>
    isConditionSatisfiableOnTarget(condition, targetId, contract)
  );
}
