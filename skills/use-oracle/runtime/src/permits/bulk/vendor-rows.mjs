/**
 * Map a bulk collector's rows to prepared rows (`preparedPermitRowSchema` in
 * `./snapshot.mjs`). Vendor-level only: field names and date formats of the
 * vendor's own answer. What a type or status means in lexicon terms is the
 * county's: pass its tested `classify` function, which receives
 * `{typeText, status, completed}` and returns `{improvement_type,
 * improvement_action, improvement_status}` or null. Without one, rows carry no
 * `lexicon` and `improvement-group` refuses them.
 *
 * No contact, owner, contractor, fee or valuation field is copied.
 */

/** `YYYY-MM-DD` from an ISO or `M/D/YYYY` value; null for blanks, zero dates and implausible years. */
export function vendorIsoDate(value, { earliestYear = 1900 } = {}) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  let year;
  let month;
  let day;
  let match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match) [, year, month, day] = match.map(Number);
  else {
    match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text);
    if (!match) return null;
    [, month, day, year] = match.map(Number);
  }
  if (year < earliestYear) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

const clean = (value) => {
  if (value === null || value === undefined) return null;
  const text = String(value).replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
};

/** Tyler EnerGov CSS search entity (`readEnergovRows`, `readEnergovKeywordRows`). */
export function energovPreparedRow({ entity, request }, { classify } = {}) {
  const typeText = [clean(entity.CaseType), clean(entity.CaseWorkclass)].filter(Boolean).join(" | ") || null;
  const status = clean(entity.CaseStatus);
  const lexicon = classify ? classify({ typeText, status, completed: false }) : null;
  return {
    id: String(entity.CaseId ?? entity.CaseNumber),
    permitNumber: clean(entity.CaseNumber),
    permitType: typeText,
    status,
    description: clean(entity.Description),
    issued: vendorIsoDate(entity.IssueDate),
    applied: vendorIsoDate(entity.ApplyDate),
    finaled: vendorIsoDate(entity.FinalDate),
    completed: vendorIsoDate(entity.CompleteDate),
    address: clean(entity.AddressDisplay),
    zip: clean(entity.Address?.PostalCode),
    parcel: clean(entity.MainParcel),
    sourceUrl: request.url,
    request,
    ...(lexicon ? { lexicon } : {}),
  };
}

const MYGOV_COMPLETE = new Set(["complete", "completed", "closed", "finaled", "final"]);

/**
 * MyGov location project (`readMygovRows`). MyGov prints no issue date: its
 * `date_completed` is the completion date of a complete project and the close
 * date of any other project that has one.
 */
export function mygovPreparedRow({ project, location, request }, { classify } = {}) {
  const status = clean(project.status);
  const complete = MYGOV_COMPLETE.has(String(status ?? "").toLowerCase());
  const done = vendorIsoDate(project.date_completed);
  const typeText = clean(project.title);
  const lexicon = classify ? classify({ typeText, status, completed: complete }) : null;
  return {
    id: String(project.project_id ?? project.id),
    permitNumber: clean(project.code_id),
    permitType: typeText,
    status,
    description: clean(project.description),
    applied: vendorIsoDate(project.date_created),
    completed: complete ? done : null,
    closed: !complete ? done : null,
    address: clean(location.address),
    sourceUrl: request.url,
    request,
    ...(lexicon ? { lexicon } : {}),
  };
}
