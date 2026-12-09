#!/usr/bin/env node
// What changed between two versions of an inference-1 configuration, and between the dry-run
// proposals each version made. The walkthrough's "Iterate" step (../SKILL.md) runs it after every
// new version and shows its output to the person.
//
//   node compare-versions.mjs <old configuration.json> <new configuration.json> \
//        [--old-run <run.json>] [--new-run <run.json>] [--json]
//
// The configurations are the bundle repository's `versions/<name>/<version>.json` files, or
// `GET /inference/configurations/<name>?version=x.y.z` saved to a file. A run file is
// `GET /inference/runs/<run_id>` of a SUCCEEDED dry run saved to a file; its `proposals` are kept
// for 90 days. Prints Markdown, or one JSON object with --json. Reads only the files it is given:
// no network, no credentials.
//
// Node standard library only.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}

/** Dot paths (array indexes as `[n]`) whose values differ, leaves only. */
export function changedPaths(a, b, prefix = "") {
  if (same(a, b)) return [];
  const bothObjects = isObject(a) && isObject(b);
  const bothArrays = Array.isArray(a) && Array.isArray(b);
  if (!bothObjects && !bothArrays) return [prefix || "(whole value)"];
  const keys = bothArrays
    ? [...Array(Math.max(a.length, b.length)).keys()]
    : [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return keys.flatMap((key) =>
    changedPaths(a[key], b[key], bothArrays ? `${prefix}[${key}]` : prefix ? `${prefix}.${key}` : key),
  );
}

/** A line diff of two texts: `-` lines only in a, `+` lines only in b, by longest common subsequence. */
export function lineDiff(a, b) {
  const lines = (text) => (text === undefined || text === null || text === "" ? [] : String(text).split("\n"));
  const x = lines(a);
  const y = lines(b);
  const lcs = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push(`- ${x[i++]}`);
    else out.push(`+ ${y[j++]}`);
  }
  while (i < x.length) out.push(`- ${x[i++]}`);
  while (j < y.length) out.push(`+ ${y[j++]}`);
  return out;
}

/** A configuration's readers by name: `source` reads as one reader named `source` (the contract's rule). */
export function readersOf(configuration) {
  if (isObject(configuration.sources)) return { unit: configuration.sources.unit, readers: configuration.sources.readers ?? {} };
  if (isObject(configuration.source)) return { unit: "item", readers: { source: configuration.source } };
  return { unit: undefined, readers: {} };
}

function keyed(before = {}, after = {}) {
  const added = Object.keys(after).filter((key) => !(key in before)).sort();
  const removed = Object.keys(before).filter((key) => !(key in after)).sort();
  const changed = Object.keys(after)
    .filter((key) => key in before && !same(before[key], after[key]))
    .sort()
    .map((key) => ({ key, paths: changedPaths(before[key], after[key]) }));
  return { added, removed, changed };
}

const value = (before, after) => (same(before, after) ? null : { before: before ?? null, after: after ?? null });

// The parts the person iterates on; everything else lands in `other`.
const COVERED = new Set(["version", "model", "limits", "prompt", "source", "sources", "assertionTypes", "destination"]);

/** What changed from one configuration version to another. */
export function compareConfigurations(before, after) {
  const readersBefore = readersOf(before);
  const readersAfter = readersOf(after);
  const otherKeys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => !COVERED.has(key)).sort();
  return {
    name: after.name ?? before.name,
    version: { before: before.version ?? null, after: after.version ?? null },
    model: { changed: changedPaths(before.model, after.model), before: before.model ?? null, after: after.model ?? null },
    dailyCostUsd: value(before.limits?.dailyCostUsd, after.limits?.dailyCostUsd),
    prompt: {
      version: value(before.prompt?.version, after.prompt?.version),
      instructions: lineDiff(before.prompt?.instructions, after.prompt?.instructions),
    },
    sources: { unit: value(readersBefore.unit, readersAfter.unit), ...keyed(readersBefore.readers, readersAfter.readers) },
    assertionTypes: keyed(before.assertionTypes, after.assertionTypes),
    destination: changedPaths(before.destination, after.destination),
    other: otherKeys.flatMap((key) => changedPaths(before[key], after[key], key)),
  };
}

const proposalsOf = (run) => {
  const record = isObject(run?.run) ? run.run : run;
  if (!isObject(record)) throw new Error("a run file must hold GET /inference/runs/<run_id>'s JSON");
  const which = `run ${record.runId ?? "(no runId)"}`;
  if (record.proposals === null) throw new Error(`${which} no longer has its proposals: they are kept 90 days. Run a new dry run.`);
  if (!isObject(record.proposals)) throw new Error(`${which} has no proposals: only a SUCCEEDED dry run (dryRun: true) keeps them`);
  return { record, assertions: record.proposals.assertions ?? [], repeats: record.proposals.repeats ?? [] };
};

// What makes two proposals "the same suggestion": its type, what it is about, and which field.
const proposalKey = (assertion) =>
  [assertion.type, assertion.destinationIdentifier ?? "", assertion.fields?.field ?? ""].join(" | ");

// What makes the same suggestion "say something different".
const proposalBody = (assertion) => ({
  scope: assertion.scope,
  beforeText: assertion.beforeText,
  afterText: assertion.afterText,
  fields: assertion.fields,
  citations: (assertion.citations ?? []).map((citation) => citation.id).sort(),
});

const summary = (assertion) => ({
  type: assertion.type,
  destinationIdentifier: assertion.destinationIdentifier ?? null,
  field: assertion.fields?.field ?? null,
  beforeText: assertion.beforeText ?? null,
  afterText: assertion.afterText ?? null,
  confidence: assertion.fields?.confidence ?? null,
  reason: assertion.reason ?? null,
});

/** How the proposals of two dry runs differ, suggestion by suggestion. */
export function compareProposals(beforeRun, afterRun) {
  const before = proposalsOf(beforeRun);
  const after = proposalsOf(afterRun);
  const group = (assertions) => {
    const groups = new Map();
    for (const assertion of assertions) {
      const key = proposalKey(assertion);
      groups.set(key, [...(groups.get(key) ?? []), assertion]);
    }
    return groups;
  };
  const groupsBefore = group(before.assertions);
  const groupsAfter = group(after.assertions);
  const added = [];
  const removed = [];
  const changed = [];
  let unchanged = 0;
  for (const key of [...new Set([...groupsBefore.keys(), ...groupsAfter.keys()])].sort()) {
    const left = groupsBefore.get(key) ?? [];
    const right = groupsAfter.get(key) ?? [];
    // Pair the same suggestions first, then the rest in order.
    const rest = [...right];
    const unpaired = [];
    for (const assertion of left) {
      const at = rest.findIndex((other) => same(proposalBody(assertion), proposalBody(other)));
      if (at >= 0) {
        rest.splice(at, 1);
        unchanged++;
      } else unpaired.push(assertion);
    }
    unpaired.forEach((assertion, index) => {
      if (index < rest.length)
        changed.push({
          before: summary(assertion),
          after: summary(rest[index]),
          paths: changedPaths(proposalBody(assertion), proposalBody(rest[index])),
        });
      else removed.push(summary(assertion));
    });
    added.push(...rest.slice(unpaired.length).map(summary));
  }
  const run = ({ record, assertions, repeats }) => ({
    runId: record.runId ?? null,
    version: record.configuration?.version ?? null,
    promptVersion: record.configuration?.promptVersion ?? null,
    costUsd: record.costUsd ?? null,
    proposals: assertions.length,
    repeats: repeats.length,
  });
  return { before: run(before), after: run(after), added, removed, changed, unchanged };
}

const code = (text) => `\`${String(text).replace(/`/g, "'")}\``;
const show = (text) => (text === null || text === undefined ? "none" : code(typeof text === "string" ? text : JSON.stringify(text)));
const suggestion = (item) =>
  `${code(item.type)} on ${code(item.destinationIdentifier ?? "?")}${item.field ? ` (${item.field})` : ""}: ${show(item.beforeText)} → ${show(item.afterText)}${
    item.confidence === null ? "" : `, confidence ${item.confidence}`
  }`;

function keyedLines(label, change) {
  const lines = [];
  for (const key of change.added) lines.push(`- ${label} ${code(key)} added`);
  for (const key of change.removed) lines.push(`- ${label} ${code(key)} removed`);
  for (const { key, paths } of change.changed) lines.push(`- ${label} ${code(key)} changed: ${paths.map(code).join(", ")}`);
  return lines;
}

/** The comparison as Markdown for the person. */
export function toMarkdown({ configuration: c, proposals: p }) {
  const lines = [`## ${c.name}: ${c.version.before ?? "?"} → ${c.version.after ?? "?"}`, ""];
  const section = (title, body) => lines.push(`### ${title}`, "", ...(body.length ? body : ["No change."]), "");

  const prompt = [];
  if (c.prompt.version) prompt.push(`Prompt version ${show(c.prompt.version.before)} → ${show(c.prompt.version.after)}.`);
  if (c.prompt.instructions.length) prompt.push("", "```diff", ...c.prompt.instructions, "```");
  else if (c.prompt.version) prompt.push("The instructions are the same.");
  section("Prompt", prompt);

  const sources = [];
  if (c.sources.unit) sources.push(`- Unit ${show(c.sources.unit.before)} → ${show(c.sources.unit.after)}`);
  sources.push(...keyedLines("Reader", c.sources));
  section("Sources", sources);

  section("Suggestion types and schemas", keyedLines("Type", c.assertionTypes));

  section(
    "Model",
    c.model.changed.map((at) => {
      const read = (model) => at.split(".").reduce((node, key) => (isObject(node) ? node[key] : undefined), model);
      return `- ${code(at)}: ${show(read(c.model.before))} → ${show(read(c.model.after))}`;
    }),
  );

  section("Daily cost cap", c.dailyCostUsd ? [`${show(c.dailyCostUsd.before)} → ${show(c.dailyCostUsd.after)} USD a day`] : []);

  const elsewhere = [...c.destination.map((at) => `destination.${at}`), ...c.other];
  if (elsewhere.length) section("Also changed", elsewhere.map((at) => `- ${code(at)}`));

  if (p) {
    const cost = (run) => (run.costUsd === null ? "cost unknown" : `$${run.costUsd.toFixed(4)}`);
    const body = [
      `Dry run ${code(p.before.runId)} (${p.before.version}, ${p.before.proposals} suggestions, ${cost(p.before)}) → ` +
        `${code(p.after.runId)} (${p.after.version}, ${p.after.proposals} suggestions, ${cost(p.after)}).`,
      "",
      `${p.unchanged} unchanged, ${p.added.length} new, ${p.removed.length} gone, ${p.changed.length} changed.`,
    ];
    if (p.before.version && p.before.version !== c.version.before)
      body.push("", `Note: the first run is of ${p.before.version}, not ${c.version.before}.`);
    if (p.after.version && p.after.version !== c.version.after)
      body.push("", `Note: the second run is of ${p.after.version}, not ${c.version.after}.`);
    if (p.added.length) body.push("", "New:", ...p.added.map((item) => `- ${suggestion(item)}`));
    if (p.removed.length) body.push("", "Gone:", ...p.removed.map((item) => `- ${suggestion(item)}`));
    if (p.changed.length)
      body.push(
        "",
        "Changed:",
        ...p.changed.map((item) => `- ${suggestion(item.before)}\n  now ${suggestion(item.after)} (${item.paths.map(code).join(", ")})`),
      );
    section("Suggestions in the latest dry runs", body);
  }
  return lines.join("\n").trimEnd() + "\n";
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
};

export function main(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "old-run": { type: "string" }, "new-run": { type: "string" }, json: { type: "boolean" } },
  });
  if (positionals.length !== 2) throw new Error("usage: compare-versions.mjs <old.json> <new.json> [--old-run <run.json>] [--new-run <run.json>] [--json]");
  if (Boolean(values["old-run"]) !== Boolean(values["new-run"])) throw new Error("give both --old-run and --new-run, or neither");
  const [before, after] = positionals.map(readJson);
  for (const [file, configuration] of positionals.map((file, index) => [file, [before, after][index]]))
    if (!isObject(configuration) || configuration.contract !== "inference-1") throw new Error(`${file} is not an inference-1 configuration`);
  if (before.name !== after.name) throw new Error(`these are two configurations (${before.name}, ${after.name}), not two versions of one`);
  const result = {
    configuration: compareConfigurations(before, after),
    proposals: values["old-run"] ? compareProposals(readJson(values["old-run"]), readJson(values["new-run"])) : null,
  };
  return values.json ? `${JSON.stringify(result, null, 2)}\n` : toMarkdown(result);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(main(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(`compare-versions: ${error.message}\n`);
    process.exit(1);
  }
}
