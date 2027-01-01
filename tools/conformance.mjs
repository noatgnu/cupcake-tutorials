#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  renderTokens,
  resolveTutorialAtRuntime,
  resolveTutorialForTarget
} from "./lib/resolver.mjs";
import {
  loadContracts,
  validateBuiltTutorial,
  validateContracts
} from "./validate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES_DIR = path.join(ROOT, "fixtures", "v2");
const SCHEMAS_DIR = path.join(ROOT, "schemas", "v2");

function runSchemasCheck() {
  const expectedSchemas = [
    "tutorial.schema.json",
    "index.schema.json",
    "targets.schema.json",
    "capabilities.schema.json",
    "translation.schema.json"
  ];
  for (const name of expectedSchemas) {
    const raw = fs.readFileSync(path.join(SCHEMAS_DIR, name), "utf8");
    const parsed = JSON.parse(raw);
    assert.equal(typeof parsed.$schema, "string", `${name} missing $schema`);
    assert.equal(typeof parsed.$id, "string", `${name} missing $id`);
  }
}

function runSuite() {
  const contract = loadContracts();
  validateContracts(contract);
  runSchemasCheck();

  const manifest = JSON.parse(
    fs.readFileSync(path.join(FIXTURES_DIR, "manifest.json"), "utf8")
  );
  assert.equal(manifest.version, 2);

  let passed = 0;

  for (const item of manifest.cases) {
    const tutorial = JSON.parse(
      fs.readFileSync(path.join(FIXTURES_DIR, item.tutorialFile), "utf8")
    );

    const direct = resolveTutorialAtRuntime(
      tutorial,
      item.target,
      item.runtimeCapabilities,
      contract
    );
    assert.deepEqual(
      direct,
      item.expected,
      `Direct runtime resolution mismatch for ${item.id}`
    );

    const built = resolveTutorialForTarget(tutorial, item.target, contract, null);
    if (built !== null) {
      validateBuiltTutorial(built, contract);
    }
    const twoStage =
      built === null
        ? null
        : resolveTutorialAtRuntime(
            built,
            item.target,
            item.runtimeCapabilities,
            contract
          );
    assert.deepEqual(
      twoStage,
      item.expected,
      `Build+runtime resolution mismatch for ${item.id}`
    );

    console.log(`PASS [case] ${item.id}`);
    passed += 1;
  }

  for (const item of manifest.tokenCases) {
    const rendered = renderTokens(
      item.text,
      item.tokenValues,
      item.target,
      contract,
      item.language
    );
    assert.equal(
      rendered,
      item.expected,
      `Token rendering mismatch for ${item.id}`
    );
    console.log(`PASS [token] ${item.id}`);
    passed += 1;
  }

  const total = manifest.cases.length + manifest.tokenCases.length;
  console.log(`\nConformance suite passed: ${passed}/${total} checks.`);
}

runSuite();
