/**
 * Gwinnett County weekly "Building Permits Issued" report (Department of
 * Planning and Development) → one row per printed permit block.
 *
 * Input is the report's text in layout order (`pdftotext -layout <pdf> -`),
 * for both the current layout (2014 onward, `ST ADDRESS, CITY:`) and the
 * 2010-2013 one (`STREET ADDRESS:`, street only). Each block starts at a
 * `CASE NUMBER` line. The printed total (`TOTAL PERMITS ISSUED:`) is returned
 * beside the parsed count so a caller can refuse a report that does not
 * reconcile.
 *
 * Kept: case number, parcel, issue date, census code, commercial/residential,
 * use, type of work, address, sewer/septic. Not kept: contractor, tenant,
 * project name, description, cost and areas (no contractor or owner data in
 * a permits group; no lexicon field for the rest).
 */
const squash = (value) =>
  value == null ? null : value.replace(/\s+/g, " ").trim() || null;

function between(line, label, nextLabels) {
  const index = line.indexOf(label);
  if (index < 0) return undefined;
  let rest = line.slice(index + label.length);
  for (const next of nextLabels) {
    const end = rest.indexOf(next);
    if (end >= 0) rest = rest.slice(0, end);
  }
  return squash(rest);
}

const HEADER =
  /CASE NUMBER\s+(?:(?!PARCEL)(\S+)\s+)?PARCEL #\s*(.*?)\s+ISSUED ON\s+(\S+)\s+PROJECT:/;

export function parseWeeklyReportText(text) {
  const lines = String(text).split("\n");
  const printedTotal = Number(text.match(/TOTAL PERMITS ISSUED:\s+(\d+)/)?.[1] ?? 0) || null;
  const period = text.match(/PERMITS ISSUED BETWEEN (\S+) AND (\S+)/);
  const rows = [];
  const stats = { headerMisses: 0, caseWrapMissing: 0 };
  let current = null;
  let wrapChecked = false;
  const flush = () => {
    if (current) rows.push(current);
    current = null;
    wrapChecked = false;
  };
  for (const line of lines) {
    const header = line.match(HEADER);
    if (header) {
      flush();
      current = {
        block: rows.length + 1,
        caseNumber: header[1] ?? null,
        parcel: squash(header[2]),
        issuedOn: header[3],
        censusCode: null,
        commRes: null,
        use: null,
        typeOfWork: null,
        address: null,
        sewerSeptic: null,
      };
      continue;
    }
    // a long case number wraps: "COMBLD2026-" on the header line, "01450" on the next
    if (current && current.caseNumber?.endsWith("-") && !wrapChecked) {
      wrapChecked = true;
      const wrapped = line.match(/^\s+(\d{3,6})(\s|$)/);
      if (wrapped) {
        current.caseNumber += wrapped[1];
        continue;
      }
      stats.caseWrapMissing += 1;
    }
    if (/CASE NUMBER/.test(line)) {
      stats.headerMisses += 1;
      continue;
    }
    if (!current) continue;
    if (/CONTRACTOR:/.test(line) && current.censusCode == null) {
      current.censusCode = squash(
        line.slice(0, line.indexOf("CONTRACTOR:")).replace(/^\s*CENSUS CODE:/, ""),
      );
    }
    const sewer = line.match(/Sewer\/Septic:\s+(Sewer|Septic)\s*$/);
    if (sewer) current.sewerSeptic = sewer[1];
    let value;
    if ((value = between(line, "ST ADDRESS, CITY:", ["TENANT:"])) !== undefined) current.address = value;
    else if ((value = between(line, "STREET ADDRESS:", ["TENANT:"])) !== undefined) current.address = value;
    if ((value = between(line, "COMM/RES:", ["USE:"])) !== undefined) current.commRes = value;
    if (/^\s*COMM\/RES:/.test(line) && (value = between(line, " USE:", ["City Limit"])) !== undefined) current.use = value;
    if ((value = between(line, "TYPE OF WORK:", ["ONLY):"])) !== undefined) current.typeOfWork = value;
  }
  flush();
  return {
    rows,
    printedTotal,
    reconciled: printedTotal == null ? null : printedTotal === rows.length,
    period: period ? [period[1], period[2]] : null,
    stats,
  };
}

/** Attach the document receipt (`fetchDocumentList` manifest entry) to its rows. */
export function weeklyReportRows(text, manifestEntry) {
  const parsed = parseWeeklyReportText(text);
  return {
    ...parsed,
    rows: parsed.rows.map((row) => ({
      ...row,
      documentUrl: manifestEntry.url,
      documentOriginalUrl: manifestEntry.originalUrl ?? manifestEntry.url,
      documentFile: manifestEntry.file,
      documentSha256: manifestEntry.sha256 ?? null,
      sourceRole: manifestEntry.sourceRole ?? "primary",
    })),
  };
}
