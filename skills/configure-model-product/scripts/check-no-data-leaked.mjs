#!/usr/bin/env node
// Blocks a Model composition that loses source data. Rules and declaration format:
// ../reference/no-data-leaked.md
//
//   node check-no-data-leaked.mjs <composition.json> --test <field-coverage test>
//        [--declaration <source-coverage.json>] [--base <pinned base composition.json>]
//        [--connector <request file>]... [--previous <composition.json before this change>]
//
// Prints one BLOCK line per leak and exits 1, or PASS and exits 0. A CONFIRM line is an exception the
// files cannot prove; the user must accept it. Node standard library only.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    test: { type: "string" },
    declaration: { type: "string" },
    base: { type: "string" },
    previous: { type: "string" },
    connector: { type: "string", multiple: true, default: [] },
  },
});
if (positionals.length !== 1) {
  console.error("usage: check-no-data-leaked.mjs <composition.json> --test <file> [--declaration <file>] [--base <file>] [--connector <file>]... [--previous <file>]");
  process.exit(2);
}
const declarationPath = options.declaration ?? path.join(path.dirname(positionals[0]), "source-coverage.json");

const blocks = [];
const confirm = [];
const block = (rule, message) => blocks.push(`BLOCK ${rule}: ${message}`);
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

/** Definitions by id, each with the properties of the local property sets it uses. */
function definitionsOf(file) {
  const bodies = new Map(readJson(file).definitions.map(({ definitionId, body }) => [definitionId, body]));
  return new Map(
    [...bodies].map(([id, body]) => {
      const sets = (body.uses ?? []).map((use) => bodies.get(use.definitionId) ?? {});
      const all = [...sets, body];
      return [id, {
        ...body,
        properties: new Map(all.flatMap((each) => Object.entries(each.properties ?? {}))),
        required: new Set(all.flatMap((each) => each.required ?? [])),
      }];
    }),
  );
}

const local = definitionsOf(positionals[0]);
const base = options.base ? definitionsOf(options.base) : new Map();
const previous = options.previous ? definitionsOf(options.previous) : new Map();
if (!existsSync(declarationPath)) {
  console.log(`BLOCK field-place: ${declarationPath} is missing, so no source field has a declared place`);
  process.exit(1);
}
const { sources = {}, nodes = {}, bookkeeping = {} } = readJson(declarationPath);
const vertices = [...local].filter(([, body]) => body.kind === "vertex");
const edges = [...local].filter(([, body]) => body.kind === "relationship");
const hasEdge = (from, to) =>
  edges.some(([, edge]) => edge.from.scope === "local" && edge.from.definitionId === from && edge.to.scope === "local" && edge.to.definitionId === to);

// Where every source field lands: "<label>.<property>", "<edge>.(to <label>)", or either after "(base) ".
const landed = new Set(Object.values(sources).flatMap((source) => Object.values(source.fields ?? {})));
function hasPlace(target) {
  const [, inBase, label, property] = /^(\(base\) )?([^.]+)\.(.+)$/.exec(target ?? "") ?? [];
  const body = (inBase ? base : local).get(label);
  if (!body) return false;
  const end = /^\(to (.+)\)$/.exec(property);
  return end ? body.to?.definitionId === end[1] : body.properties.has(property);
}

const testText = options.test && existsSync(options.test) ? readFileSync(options.test, "utf8") : "";
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const testLists = (field, target) =>
  testText.includes(path.basename(declarationPath)) ||
  new RegExp(`(?<![\\w.])(["']?)${literal(field)}\\1\\s*:\\s*["']${literal(String(target))}["']`).test(testText);

// A partial response: any field mask except the whole-record wildcard.
const MASK = /["'?&\s](fields|fieldMask|readMask|personFields|opt_fields|\$select|x-goog-fieldmask)(?:\.\$)?(?:=|["']?\s*[:=,]\s*["'])(?!\*(?:["'&\s]|$))[^"'&\s]+/i;
for (const file of options.connector) {
  readFileSync(file, "utf8").split("\n").forEach((line, index) => {
    const mask = MASK.exec(` ${line}`);
    if (mask) block("field-mask", `${file}:${index + 1} asks for picked fields (${mask[1]}); request the whole record`);
  });
}

const accounted = new Set(); // vertices that are a source record or a part of one
if (Object.keys(sources).length > 0 && !testText) block("field-place", "no field-coverage test; pass it with --test");
for (const [name, source] of Object.entries(sources)) {
  const { storedOn, identity, neverChanges, readCanFail, parts = [], fields = {}, request } = source;

  if (!request) block("field-mask", `${name} declares no request`);
  else if (MASK.test(` ${request}`)) block("field-mask", `${name} is requested with picked fields: ${request}`);

  if (Object.keys(fields).length === 0) block("field-place", `${name} lists no reference fields`);
  for (const [field, target] of Object.entries(fields)) {
    if (!hasPlace(target)) block("field-place", `${name} ${field} has no place (${target || "none declared"})`);
    else if (testText && !testLists(field, target)) block("field-place", `${name} ${field} -> ${target} is not in the field-coverage test (--test)`);
  }

  // A record whose vertex an extension cannot change: no raw_json, so every field needs its own place.
  const baseLabel = /^\(base\) (.+)$/.exec(storedOn ?? "")?.[1];
  if (baseLabel) {
    if (!base.has(baseLabel)) block("whole-record", `${name} is stored on ${storedOn}, which --base does not define`);
    else if (!base.get(baseLabel).required.has("raw_json")) {
      confirm.push(`${name} is not kept whole: base ${baseLabel} has no raw_json, so only its ${Object.keys(fields).length} listed fields are stored`);
    }
    continue;
  }

  const record = local.get(storedOn);
  if (!record || !["vertex", "relationship"].includes(record.kind)) {
    block("whole-record", `${name} has no vertex or link to be stored on (${storedOn ?? "none declared"})`);
    continue;
  }
  if (record.properties.get("raw_json")?.type !== "string") {
    block("whole-record", `${storedOn} has no raw_json for the whole ${name}`);
  } else if (!record.required.has("raw_json")) {
    // Only a link can outlive a refused read. Nothing read from this source may be required on it then.
    const others = new Set(Object.entries(sources).filter(([other]) => other !== name).flatMap(([, other]) => Object.values(other.fields ?? {})));
    const own = [...record.required].filter((property) => landed.has(`${storedOn}.${property}`) && !others.has(`${storedOn}.${property}`));
    if (record.kind !== "relationship" || !record.properties.has(readCanFail) || record.required.has(readCanFail) || own.length > 0) {
      block("whole-record", `${storedOn}.raw_json is not required, so ${name} can be stored without its whole record`);
    } else {
      confirm.push(`${storedOn}.raw_json is optional because the ${name} read can fail; writers must send it whenever they send ${readCanFail}`);
    }
  }
  if (record.kind === "relationship") continue;

  accounted.add(storedOn);
  if (neverChanges) {
    confirm.push(`${name} never changes: ${neverChanges}`);
  } else {
    const root = local.get(identity);
    if (root?.kind !== "vertex" || identity === storedOn || !hasEdge(identity, storedOn)) {
      block("mutable-record", `${storedOn} holds a changing ${name} without an identity vertex linked to it as a version`);
    } else if (!Object.hasOwn(nodes, identity)) {
      block("mutable-record", `${identity} must be declared in nodes, so it holds only its key`);
    } else {
      const missing = [...root.properties.keys()].filter((property) => !record.required.has(property));
      if (missing.length > 0) block("mutable-record", `${storedOn} must repeat and require ${identity}'s ${missing.join(", ")}`);
    }
    if (!record.required.has("effective_at") || record.properties.get("effective_at")?.format !== "date-time") {
      block("mutable-record", `${storedOn} needs a required date-time effective_at to order its versions`);
    }
  }
  for (const part of parts) {
    if (local.get(part)?.kind === "vertex" && hasEdge(storedOn, part)) accounted.add(part);
    else block("whole-record", `${part} is declared part of ${name} but ${storedOn} does not link to it`);
  }
}

// Shared vertices: every writer must build the same properties from the same key, or the content
// hash gives two nodes for one thing.
for (const [label, shapes] of Object.entries(nodes)) {
  const body = local.get(label);
  if (body?.kind !== "vertex" || accounted.has(label)) {
    block("split-node", `${label} is declared in nodes but is ${body ? "a source record" : "not a vertex here"}`);
    continue;
  }
  const covered = new Set();
  for (const { key = [], writers = {} } of shapes) {
    const entries = Object.entries(writers);
    if (key.length === 0 || entries.length === 0) block("split-node", `${label} has a shape with no key or no writer`);
    const [firstName, first] = entries[0] ?? [];
    for (const [writer, built] of entries) {
      const properties = Object.keys(built);
      properties.forEach((property) => covered.add(property));
      for (const property of new Set([...body.required, ...key])) {
        if (!Object.hasOwn(built, property)) block("split-node", `${writer} writes ${label} without ${property}`);
      }
      if (!isDeepStrictEqual(new Set(properties), new Set(Object.keys(first)))) {
        block("split-node", `${firstName} and ${writer} write ${label} with different properties`);
      }
      for (const property of properties.filter((each) => !key.includes(each))) {
        const used = [...String(built[property]).matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
        if (used.length === 0 || used.some((each) => !key.includes(each))) {
          block("split-node", `${writer} sends ${label}.${property} as "${built[property]}"; build it from the key (${key.join(", ")})`);
        } else if (built[property] !== first[property]) {
          block("split-node", `${firstName} and ${writer} build ${label}.${property} differently`);
        }
      }
    }
  }
  for (const property of body.properties.keys()) {
    if (!covered.has(property)) block("unknown-property", `${label}.${property} is written by no declared writer`);
  }
}

// The other way: every vertex is accounted for and every stored property has a reason to exist.
const reasons = new Map(Object.entries(bookkeeping));
const usedReasons = new Set();
for (const [label, body] of [...vertices, ...edges]) {
  if (body.kind === "vertex" && body.identity?.strategy !== "contentHash") {
    block("mutable-record", `${label} is keyed (${body.identity?.strategy ?? "no identity"}), so it would be changed in place`);
  }
  if (Object.hasOwn(nodes, label) || isDeepStrictEqual(body, previous.get(label))) continue;
  if (body.kind === "vertex" && !accounted.has(label)) {
    block("mutable-record", `${label} is not a version, a part of one, or a key-only vertex in nodes`);
  }
  for (const property of body.properties.keys()) {
    const id = `${label}.${property}`;
    const reason = [id, property].find((each) => reasons.get(each));
    if (reason) usedReasons.add(reason);
    else if (!landed.has(id) && !(property === "raw_json" && Object.values(sources).some((source) => source.storedOn === label))) {
      block("unknown-property", `${id} is neither a source field nor declared bookkeeping`);
    }
  }
}
if (usedReasons.size > 0) console.log(`Bookkeeping, not source fields: ${[...usedReasons].sort().join(", ")}`);
for (const line of confirm) console.log(`CONFIRM ${line}`);
for (const line of blocks) console.log(line);
const fieldCount = Object.values(sources).reduce((total, source) => total + Object.keys(source.fields ?? {}).length, 0);
console.log(
  blocks.length > 0
    ? `BLOCKED: ${blocks.length} leak(s). Do not call this model ready.`
    : `PASS: ${fieldCount} source fields of ${Object.keys(sources).length} records have a place; ${confirm.length} exception(s) to confirm`,
);
process.exitCode = blocks.length > 0 ? 1 : 0;
