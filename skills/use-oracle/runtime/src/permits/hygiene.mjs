/**
 * Hygiene for bulk permit rows, applied before anything is linked, counted or
 * published. County-neutral: the term list and the fields come from the caller.
 */

/** Records that are filed in a permit system but improve no property. */
export const DEFAULT_NOT_IMPROVEMENT_TERMS = Object.freeze([
  "garage sale",
  "special event",
  "registration",
]);

const squash = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Returns `(row) => matched term | null`. A term matches as whole words,
 * ignoring case and punctuation, in any of the named fields (`permitType`
 * by default; add `description` only when the county's descriptions were
 * checked, because free text mentions these words on real permits).
 */
export function createNotImprovementFilter({
  terms = DEFAULT_NOT_IMPROVEMENT_TERMS,
  fields = ["permitType"],
} = {}) {
  const wanted = terms.map((term) => ({ term, needle: ` ${squash(term)} ` })).filter(
    ({ needle }) => needle.trim() !== "",
  );
  return (row) => {
    for (const field of fields) {
      const text = ` ${squash(row?.[field])} `;
      for (const { term, needle } of wanted) {
        if (text.includes(needle)) return term;
      }
    }
    return null;
  };
}

/** Split rows into improvements and filtered rows (each with its matched term). */
export function filterNotImprovements(rows, options) {
  const match = createNotImprovementFilter(options);
  const kept = [];
  const filtered = [];
  for (const row of rows) {
    const term = match(row);
    if (term) filtered.push({ row, term });
    else kept.push(row);
  }
  return { kept, filtered };
}

/**
 * Key for de-duplication: permit type plus permit number, case and spacing
 * ignored. `null` when the row has no permit number (such a row is never
 * treated as a duplicate).
 */
export function permitTypeNumberKey(row, { typeOf, numberOf } = {}) {
  const number = squash(numberOf ? numberOf(row) : row?.permitNumber);
  if (!number) return null;
  return `${squash(typeOf ? typeOf(row) : row?.permitType)}|${number}`;
}

/**
 * De-duplicate by permit type + number, keeping the FIRST row. Order the
 * input so the preferred source comes first (the issuer before a copy).
 * `seen` may be passed in to de-duplicate across calls, for example against
 * keys already published for the county.
 */
export function dedupeByTypeAndNumber(rows, { typeOf, numberOf, seen = new Set() } = {}) {
  const kept = [];
  const duplicates = [];
  for (const row of rows) {
    const key = permitTypeNumberKey(row, { typeOf, numberOf });
    if (key && seen.has(key)) {
      duplicates.push(row);
      continue;
    }
    if (key) seen.add(key);
    kept.push(row);
  }
  return { kept, duplicates, seen };
}
