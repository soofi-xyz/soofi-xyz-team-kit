#!/usr/bin/env node
// Tests of skills/configure-inference-product/scripts/compare-versions.mjs, which Elgyem runs after
// each new configuration version to show what changed and how the dry-run suggestions moved.
//
//   node --test scripts/test-inference-compare-versions.mjs
//
// Node standard library only. Fixtures are made up; no real meeting or email text.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../skills/configure-inference-product/scripts/compare-versions.mjs");
const { changedPaths, compareConfigurations, compareProposals, lineDiff, main, readersOf } = await import(SCRIPT);

const reader = (label) => ({
  persist: { items: { gremlin: `g.V().hasLabel('${label}')` } },
  evidence: { id: "id", label, edge: `assertion_derived_from_${label}` },
});

const v1 = () => ({
  contract: "inference-1",
  name: "test-planner",
  version: "1.0.0",
  title: "Test planner",
  sources: { unit: "window", readers: { meet: reader("utterance") } },
  destination: { id: "id", scopes: { all: { identifier: "plan:test", system: "PRISM" } } },
  model: { id: "claude-opus-5-5", maxOutputTokens: 32000, thinking: { effort: "medium" } },
  prompt: { version: "test-planner-1", instructions: "Read the meetings.\nSuggest status changes." },
  assertionTypes: {
    change_status: {
      description: "Change an element's status.",
      scope: "SMALL",
      destination: "PLAN_ELEMENT",
      schema: { type: "object", additionalProperties: false, required: ["element"], properties: { element: { type: "string" } } },
    },
  },
  limits: { dailyCostUsd: 5 },
});

const v2 = () => {
  const next = v1();
  next.version = "1.1.0";
  next.sources.readers.gmail = reader("email_mailbox_message");
  next.model.thinking.effort = "high";
  next.prompt = { version: "test-planner-2", instructions: "Read the meetings and email.\nSuggest status changes.\nSkip renames." };
  next.assertionTypes.change_status.schema.properties.confidence = { type: "number" };
  next.assertionTypes.add_element = { description: "Add an element.", scope: "BROAD", destination: "PLAN", schema: { type: "object" } };
  next.limits.dailyCostUsd = 10;
  return next;
};

const proposal = (destination, afterText, extra = {}) => ({
  type: "change_status",
  kind: "PLAN_ELEMENT",
  destinationIdentifier: destination,
  scope: "SMALL",
  reason: "Decided in the meeting.",
  beforeText: "PLANNED",
  afterText,
  fields: { field: "status", confidence: 0.8 },
  citations: [{ id: "u1", reader: "meet", label: "utterance", row: {} }],
  ...extra,
});

const run = (runId, version, assertions, costUsd = 0.12) => ({
  runId,
  dryRun: true,
  status: "SUCCEEDED",
  configuration: { name: "test-planner", version, promptVersion: "p" },
  costUsd,
  proposed: { assertions: assertions.length, repeats: 0, key: "dry-runs/x/1.json" },
  proposals: { assertions, repeats: [] },
});

test("changedPaths lists only the leaves that differ", () => {
  assert.deepEqual(changedPaths({ a: 1, b: { c: 2, d: 3 } }, { a: 1, b: { c: 2, d: 4 } }), ["b.d"]);
  assert.deepEqual(changedPaths({ a: [1, 2] }, { a: [1, 3, 4] }), ["a[1]", "a[2]"]);
  assert.deepEqual(changedPaths({ a: 1 }, { a: 1 }), []);
  assert.deepEqual(changedPaths({ b: 1, a: 2 }, { a: 2, b: 1 }), [], "key order is not a change");
});

test("lineDiff marks removed and added lines", () => {
  assert.deepEqual(lineDiff("a\nb\nc", "a\nB\nc\nd"), ["- b", "+ B", "+ d"]);
  assert.deepEqual(lineDiff("same", "same"), []);
  assert.deepEqual(lineDiff(undefined, "new"), ["+ new"], "no instructions is no lines");
  assert.deepEqual(lineDiff("old", ""), ["- old"]);
});

test("readersOf reads `source` as one reader named source", () => {
  const { sources, ...rest } = v1();
  const single = { ...rest, source: sources.readers.meet };
  assert.deepEqual(readersOf(single), { unit: "item", readers: { source: sources.readers.meet } });
  assert.deepEqual(Object.keys(readersOf(v1()).readers), ["meet"]);
});

test("compareConfigurations covers prompt, sources, schemas, model and cost cap", () => {
  const result = compareConfigurations(v1(), v2());
  assert.deepEqual(result.version, { before: "1.0.0", after: "1.1.0" });
  assert.deepEqual(result.prompt.version, { before: "test-planner-1", after: "test-planner-2" });
  assert.deepEqual(result.prompt.instructions, ["- Read the meetings.", "+ Read the meetings and email.", "+ Skip renames."]);
  assert.deepEqual(result.sources.added, ["gmail"]);
  assert.deepEqual(result.sources.removed, []);
  assert.equal(result.sources.unit, null);
  assert.deepEqual(result.assertionTypes.added, ["add_element"]);
  assert.deepEqual(result.assertionTypes.changed, [{ key: "change_status", paths: ["schema.properties.confidence"] }]);
  assert.deepEqual(result.model.changed, ["thinking.effort"]);
  assert.deepEqual(result.dailyCostUsd, { before: 5, after: 10 });
  assert.deepEqual(result.destination, []);
  assert.deepEqual(result.other, []);
});

test("compareConfigurations reports nothing for the same content", () => {
  const result = compareConfigurations(v1(), v1());
  assert.deepEqual(result.prompt, { version: null, instructions: [] });
  assert.deepEqual(result.sources, { unit: null, added: [], removed: [], changed: [] });
  assert.equal(result.dailyCostUsd, null);
  assert.deepEqual(result.model.changed, []);
});

test("compareConfigurations notices a removed cost cap and a reader's changed query", () => {
  const next = v1();
  delete next.limits;
  next.sources.readers.meet.persist.items.gremlin = "g.V().hasLabel('utterance').limit(10)";
  next.title = "Renamed";
  const result = compareConfigurations(v1(), next);
  assert.deepEqual(result.dailyCostUsd, { before: 5, after: null });
  assert.deepEqual(result.sources.changed, [{ key: "meet", paths: ["persist.items.gremlin"] }]);
  assert.deepEqual(result.other, ["title"]);
});

test("compareProposals pairs suggestions by type, destination and field", () => {
  const before = run("r1", "1.0.0", [proposal("e/1", "DONE"), proposal("e/2", "IN_PROGRESS"), proposal("e/3", "BLOCKED")]);
  const after = run("r2", "1.1.0", [
    proposal("e/1", "DONE"),
    proposal("e/2", "DONE", { fields: { field: "status", confidence: 0.9 } }),
    proposal("e/4", "IN_PROGRESS"),
  ]);
  const result = compareProposals(before, after);
  assert.equal(result.unchanged, 1);
  assert.deepEqual(result.added.map((item) => item.destinationIdentifier), ["e/4"]);
  assert.deepEqual(result.removed.map((item) => item.destinationIdentifier), ["e/3"]);
  assert.equal(result.changed.length, 1);
  assert.equal(result.changed[0].before.afterText, "IN_PROGRESS");
  assert.equal(result.changed[0].after.afterText, "DONE");
  assert.deepEqual(result.changed[0].paths, ["afterText", "fields.confidence"]);
  assert.deepEqual(result.before, { runId: "r1", version: "1.0.0", promptVersion: "p", costUsd: 0.12, proposals: 3, repeats: 0 });
});

test("compareProposals keeps duplicates under one key apart", () => {
  const before = run("r1", "1.0.0", [proposal("e/1", "DONE"), proposal("e/1", "DONE")]);
  const after = run("r2", "1.1.0", [proposal("e/1", "DONE")]);
  const result = compareProposals(before, after);
  assert.equal(result.unchanged, 1);
  assert.equal(result.removed.length, 1);
  assert.equal(result.added.length, 0);
});

test("compareProposals ignores citation order and reads a wrapped run", () => {
  const two = [
    { id: "u1", reader: "meet" },
    { id: "u2", reader: "meet" },
  ];
  const before = run("r1", "1.0.0", [proposal("e/1", "DONE", { citations: two })]);
  const after = { run: run("r2", "1.1.0", [proposal("e/1", "DONE", { citations: [...two].reverse() })]) };
  assert.equal(compareProposals(before, after).unchanged, 1);
});

test("compareProposals refuses a run without proposals", () => {
  assert.throws(() => compareProposals({ ...run("r1", "1.0.0", []), proposals: null }, run("r2", "1.1.0", [])), /kept 90 days/);
  const real = run("r1", "1.0.0", []);
  delete real.proposals;
  assert.throws(() => compareProposals(real, run("r2", "1.1.0", [])), /only a SUCCEEDED dry run/);
});

test("the command line prints Markdown and JSON and refuses wrong input", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "compare-versions-"));
  try {
    const file = (name, content) => {
      const at = path.join(dir, name);
      writeFileSync(at, JSON.stringify(content));
      return at;
    };
    const oldFile = file("1.0.0.json", v1());
    const newFile = file("1.1.0.json", v2());
    const oldRun = file("r1.json", run("r1", "1.0.0", [proposal("e/1", "DONE"), proposal("e/3", "BLOCKED")]));
    const newRun = file("r2.json", run("r2", "1.1.0", [proposal("e/1", "DONE"), proposal("e/4", "IN_PROGRESS")], 0.2));

    const markdown = spawnSync(process.execPath, [SCRIPT, oldFile, newFile, "--old-run", oldRun, "--new-run", newRun], { encoding: "utf8" });
    assert.equal(markdown.status, 0, markdown.stderr);
    for (const expected of [
      "## test-planner: 1.0.0 → 1.1.0",
      "Prompt version `test-planner-1` → `test-planner-2`.",
      "+ Skip renames.",
      "- Reader `gmail` added",
      "- Type `add_element` added",
      "- Type `change_status` changed: `schema.properties.confidence`",
      "- `thinking.effort`: `medium` → `high`",
      "`5` → `10` USD a day",
      "1 unchanged, 1 new, 1 gone, 0 changed.",
      "$0.2000",
      "`change_status` on `e/4` (status): `PLANNED` → `IN_PROGRESS`, confidence 0.8",
    ])
      assert.ok(markdown.stdout.includes(expected), `missing ${JSON.stringify(expected)} in:\n${markdown.stdout}`);

    const json = JSON.parse(main([oldFile, newFile, "--json"]));
    assert.equal(json.proposals, null);
    assert.deepEqual(json.configuration.sources.added, ["gmail"]);

    assert.match(main([oldFile, oldFile]), /### Prompt\n\nNo change\./);

    const other = file("other.json", { ...v1(), name: "another" });
    const refused = spawnSync(process.execPath, [SCRIPT, oldFile, other], { encoding: "utf8" });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /two configurations/);
    assert.throws(() => main([oldFile, newFile, "--old-run", oldRun]), /both --old-run and --new-run/);
    assert.throws(() => main([oldFile, file("x.json", { name: "test-planner" })]), /not an inference-1 configuration/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
