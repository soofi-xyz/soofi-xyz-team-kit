#!/usr/bin/env node
// Flags transform output whose raw site address names a unit (UNIT 4, APT B, # 12) while
// every structured address leaves unit_identifier empty: the unit was lost in parsing.
// The lexicon cannot catch this (it does not read the raw string), so it is a transform
// check, run on the samples before opening the pull request (SKILL.md, step 4).
//
// Usage: node check-unit-markers.mjs <property dir or data dir>...
// Each argument is a directory of a property's JSON files (a transform output, or an
// unzipped property with its files at the top level or under data/). Prints one JSON
// line per directory and exits 1 when any directory has a lost unit.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// A unit designator followed by its identifier. `#` may stand alone ("# 12", "#12").
// Kept to designators that always mean a unit; STE/SUITE and LOT are left out on purpose.
const UNIT_MARKER = /(?:^|[\s,])(?:UNIT|APT|APARTMENT)\b\.?\s*#?\s*([A-Z0-9][A-Z0-9-]*)\b|#\s*([A-Z0-9][A-Z0-9-]*)\b/i;

/** The unit the raw address names, or null. */
export function rawUnit(raw) {
  if (typeof raw !== 'string') return null;
  const m = raw.match(UNIT_MARKER);
  return m ? (m[1] || m[2]).toUpperCase() : null;
}

const jsonFiles = (dir) => {
  const data = path.join(dir, 'data');
  const root = existsSync(data) && statSync(data).isDirectory() ? data : dir;
  return readdirSync(root)
    .filter((n) => n.endsWith('.json'))
    .map((n) => path.join(root, n));
};

const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

const empty = (v) => v === null || v === undefined || String(v).trim() === '';

/** { dir, raw, rawUnit, structured, ok, reason } for one property directory. */
export function checkDir(dir) {
  const records = jsonFiles(dir)
    .map((file) => ({ file: path.basename(file), body: read(file) }))
    .filter((r) => r.body && typeof r.body === 'object' && !Array.isArray(r.body));
  const raws = records
    .map((r) => r.body.unnormalized_address)
    .filter((v) => typeof v === 'string' && v.trim() !== '');
  const structured = records.filter((r) => Object.hasOwn(r.body, 'unit_identifier'));
  const raw = raws[0] ?? null;
  const unit = raws.map(rawUnit).find(Boolean) ?? null;
  const base = { dir, raw, rawUnit: unit, structured: structured.map((r) => r.file) };
  if (!unit) return { ...base, ok: true, reason: 'raw address names no unit' };
  if (structured.length === 0) {
    return { ...base, ok: false, reason: 'raw address names a unit but no structured address was written' };
  }
  if (structured.every((r) => empty(r.body.unit_identifier))) {
    return { ...base, ok: false, reason: `raw address names unit ${unit} but unit_identifier is empty` };
  }
  return { ...base, ok: true, reason: 'unit kept' };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dirs = process.argv.slice(2);
  if (dirs.length === 0) {
    console.error('usage: node check-unit-markers.mjs <property dir>...');
    process.exit(2);
  }
  let failed = 0;
  for (const dir of dirs) {
    const result = checkDir(dir);
    if (!result.ok) failed += 1;
    console.log(JSON.stringify(result));
  }
  console.error(`${dirs.length - failed} of ${dirs.length} passed`);
  process.exit(failed ? 1 : 0);
}
