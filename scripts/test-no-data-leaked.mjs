#!/usr/bin/env node
// Tests skills/configure-model-product/scripts/check-no-data-leaked.mjs: one clean synthetic
// composition that passes, and one failing fixture per block, each a single leak added to it.
//
//   node --test scripts/test-no-data-leaked.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../skills/configure-model-product/scripts/check-no-data-leaked.mjs");

const text = { type: "string" };
const vertex = (properties, required) => ({ kind: "vertex", properties, required, identity: { strategy: "contentHash" } });
const link = (from, to, properties = {}, required = []) => ({
  kind: "relationship", properties, required,
  from: { scope: "local", definitionId: from }, to: { scope: "local", definitionId: to },
});

/** A booking that changes (identity and versions) and a room reading kept on a link. */
const clean = () => ({
  definitions: {
    booking: vertex({ booking_id: text }, ["booking_id"]),
    booking_version: vertex(
      { booking_id: text, effective_at: { type: "string", format: "date-time" }, title: text, raw_json: text },
      ["booking_id", "effective_at", "raw_json"],
    ),
    room: vertex({ room_code: text, room_uri: text }, ["room_code", "room_uri"]),
    booking_has_booking_version: link("booking", "booking_version"),
    booking_version_in_room: link("booking_version", "room", { capacity: text, raw_json: text }, ["raw_json"]),
  },
  declaration: {
    sources: {
      Booking: {
        request: "GET /bookings?limit=250", storedOn: "booking_version", identity: "booking",
        fields: { id: "booking_version.booking_id", title: "booking_version.title", color: "booking_version.raw_json" },
      },
      Room: {
        request: "GET /rooms/{code}?fields=*", storedOn: "booking_version_in_room",
        fields: { code: "room.room_code", capacity: "booking_version_in_room.capacity", "host.name": "booking_version_in_room.raw_json" },
      },
    },
    nodes: {
      booking: [{ key: ["booking_id"], writers: { bookings: { booking_id: "id" } } }],
      room: [{
        key: ["room_code"],
        writers: {
          bookings: { room_code: "room", room_uri: "https://rooms.example/{room_code}" },
          rooms: { room_code: "code", room_uri: "https://rooms.example/{room_code}" },
        },
      }],
    },
    bookkeeping: { effective_at: "orders versions" },
  },
  connector: { Method: "GET", Path: "/bookings", Query: { limit: "250" } },
});

function run(change = () => {}, { coverage, extra = {} } = {}) {
  const fixture = clean();
  change(fixture);
  const dir = mkdtempSync(path.join(tmpdir(), "no-data-leaked-"));
  const file = (name, content) => {
    const target = path.join(dir, name);
    writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content, null, 2));
    return target;
  };
  const composition = (definitions) => ({ definitions: Object.entries(definitions).map(([definitionId, body]) => ({ definitionId, body })) });
  try {
    const args = [SCRIPT, file("composition.json", composition(fixture.definitions)), "--connector", file("connector.json", fixture.connector)];
    if (fixture.declaration) file("source-coverage.json", fixture.declaration);
    if (coverage !== null) args.push("--test", file("coverage.test.ts", coverage ?? 'import coverage from "./source-coverage.json";'));
    for (const [name, definitions] of Object.entries(extra)) args.push(`--${name}`, file(`${name}.json`, composition(definitions)));
    const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.equal(stderr, "");
    return { status, stdout, blocks: stdout.split("\n").filter((line) => line.startsWith("BLOCK ")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a composition that keeps every record whole passes with nothing to confirm", () => {
  const { status, stdout } = run();
  assert.equal(status, 0, stdout);
  assert.match(stdout, /PASS: 6 source fields of 2 records have a place; 0 exception/);
});

// [what leaks, the one change that causes it, the only BLOCK line expected]
const LEAKS = [
  ["a version without raw_json required", (f) => f.definitions.booking_version.required.pop(), /^BLOCK whole-record: booking_version\.raw_json is not required/],
  ["a link reading without raw_json", (f) => {
    f.definitions.booking_version_in_room = link("booking_version", "room", { capacity: text });
    f.declaration.sources.Room.fields["host.name"] = "booking_version_in_room.capacity";
  }, /^BLOCK whole-record: booking_version_in_room has no raw_json/],
  ["a record stored nowhere", (f) => delete f.declaration.sources.Room.storedOn, /^BLOCK whole-record: Room has no vertex or link/],
  ["a reference field with no place", (f) => { f.declaration.sources.Booking.fields.location = "booking_version.location"; }, /^BLOCK field-place: Booking location has no place/],
  ["a stored property no source sends", (f) => { f.definitions.booking_version.properties.importance = text; }, /^BLOCK unknown-property: booking_version\.importance/],
  ["a field mask in the declared request", (f) => { f.declaration.sources.Booking.request = "GET /bookings?fields=id,title"; }, /^BLOCK field-mask: Booking is requested with picked fields/],
  ["a field mask in the connector", (f) => { f.connector.Query.fields = "id,title"; }, /^BLOCK field-mask: .*connector\.json:\d+ asks for picked fields/],
  ["a changing record as one vertex", (f) => delete f.declaration.sources.Booking.identity, /^BLOCK mutable-record: booking_version holds a changing Booking/],
  ["a keyed vertex", (f) => { f.definitions.room.identity = { strategy: "properties", properties: ["room_code"] }; }, /^BLOCK mutable-record: room is keyed/],
  ["versions with no business time", (f) => { f.definitions.booking_version.properties.effective_at = text; }, /^BLOCK mutable-record: booking_version needs a required date-time effective_at/],
  ["an undeclared vertex", (f) => { f.definitions.guest = vertex({}, []); }, /^BLOCK mutable-record: guest is not a version/],
  ["a writer that copies the link instead of building it from the key", (f) => { f.declaration.nodes.room[0].writers.rooms.room_uri = "room.uri"; }, /^BLOCK split-node: rooms sends room\.room_uri as "room\.uri"; build it from the key/],
  ["two writers that build the link differently", (f) => { f.declaration.nodes.room[0].writers.rooms.room_uri = "https://rooms.example/r/{room_code}"; }, /^BLOCK split-node: bookings and rooms build room\.room_uri differently/],
  ["two writers that send different properties", (f) => {
    f.definitions.room.required = ["room_code"];
    delete f.declaration.nodes.room[0].writers.rooms.room_uri;
  }, /^BLOCK split-node: bookings and rooms write room with different properties/],
];
for (const [name, change, expected] of LEAKS) {
  test(`blocks ${name}`, () => {
    const { status, stdout, blocks } = run(change);
    assert.equal(status, 1, stdout);
    assert.equal(blocks.length, 1, stdout);
    assert.match(blocks[0], expected);
  });
}

test("blocks a composition with every kind of leak, naming all six rules", () => {
  const { status, blocks } = run((f) => LEAKS.filter(([name]) => !/stored nowhere|link reading|different properties|differently/.test(name)).forEach(([, change]) => change(f)));
  assert.equal(status, 1);
  assert.deepEqual([...new Set(blocks.map((line) => line.split(/[ :]/)[1]))].sort(), ["field-mask", "field-place", "mutable-record", "split-node", "unknown-property", "whole-record"]);
});

test("blocks a missing declaration, a missing coverage test and a field the test does not list", () => {
  assert.match(run((f) => { f.declaration = undefined; }).blocks[0], /source-coverage\.json is missing/);
  assert.match(run(undefined, { coverage: null }).blocks.join(), /no field-coverage test/);
  const rows = Object.values(clean().declaration.sources).flatMap(({ fields }) => Object.entries(fields)).map(([field, target]) => `"${field}": "${target}",`);
  assert.equal(run(undefined, { coverage: rows.join("\n") }).status, 0);
  assert.match(run(undefined, { coverage: rows.slice(1).join("\n") }).blocks[0], /Booking id -> booking_version\.booking_id is not in the field-coverage test/);
});

test("an optional raw_json is accepted only on a link whose read can fail, and must be confirmed", () => {
  const optional = (f) => { f.definitions.booking_version_in_room.required = []; };
  assert.equal(run(optional).status, 1);
  const declared = run((f) => { optional(f); f.declaration.sources.Room.readCanFail = "capacity"; });
  assert.equal(declared.status, 0, declared.stdout);
  assert.match(declared.stdout, /^CONFIRM booking_version_in_room\.raw_json is optional/m);
  // A field from that read being required means the link can hold it without the whole record.
  assert.equal(run((f) => {
    f.definitions.booking_version_in_room.properties.read_at = text;
    f.definitions.booking_version_in_room.required = ["capacity"];
    f.declaration.bookkeeping.read_at = "when it was read";
    f.declaration.sources.Room.readCanFail = "read_at";
  }).status, 1);
});

test("a record on a base vertex without raw_json must be confirmed", () => {
  const { status, stdout } = run((f) => {
    f.declaration.sources.Call = { request: "GET /calls/{id}", storedOn: "(base) call", fields: { id: "(base) call.call_id" } };
  }, { extra: { base: { call: vertex({ call_id: text }, ["call_id"]) } } });
  assert.equal(status, 0, stdout);
  assert.match(stdout, /^CONFIRM Call is not kept whole: base call has no raw_json/m);
});

test("a record that never changes, with its repeated values as linked parts, must be confirmed", () => {
  const change = (f) => {
    f.definitions.receipt = vertex({ raw_json: text }, ["raw_json"]);
    f.definitions.receipt_line = vertex({ amount: text }, ["amount"]);
    f.definitions.receipt_has_receipt_line = link("receipt", "receipt_line");
    f.declaration.sources.Receipt = {
      request: "GET /receipts", storedOn: "receipt", neverChanges: "receipts are final", parts: ["receipt_line"],
      fields: { "lines[].amount": "receipt_line.amount" },
    };
  };
  const { status, stdout } = run(change);
  assert.equal(status, 0, stdout);
  assert.match(stdout, /^CONFIRM Receipt never changes: receipts are final/m);
  assert.match(run((f) => { change(f); delete f.definitions.receipt_has_receipt_line; }).blocks[0], /receipt does not link to it/);
});

test("--previous skips definitions this change leaves alone, and nothing else", () => {
  const old = vertex({ note: text }, []);
  const add = (f) => { f.definitions.old_record = { ...old }; };
  assert.equal(run(add).status, 1);
  assert.equal(run(add, { extra: { previous: { old_record: old } } }).status, 0);
  assert.equal(run(add, { extra: { previous: { old_record: vertex({}, []) } } }).status, 1);
});
