/**
 * City of Snellville monthly "building permits issued" reports → one row per
 * permit. The reports are scanned print-outs ("PROJECT MASTER REPORT",
 * 2011 onward) or printed permit cards (2003-2006), so the input is OCR
 * output: one text box per recognised run,
 * `{page, x, y, w, h, text}` with coordinates as fractions of the page
 * (origin top-left). The runtime bundles no OCR engine; produce the boxes
 * with any engine that returns text boxes and keep them beside the PDF.
 *
 * Boxes are grouped into lines by their vertical centre; a block starts at a
 * `PROJECT:` line (master report) or a `Permit ID:` line (card). An issue
 * date outside the report's printed period is an OCR misread and is dropped,
 * never repaired by guess.
 */
function fixDate(value) {
  const match = value?.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/);
  if (!match || match[3] === "0000") return null;
  return `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
}

function pageLines(boxes) {
  const sorted = [...boxes].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const lines = [];
  for (const box of sorted) {
    const centre = box.y + box.h / 2;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.centre - centre) < 0.006) last.boxes.push(box);
    else lines.push({ centre, boxes: [box] });
  }
  return lines.map((line) =>
    line.boxes
      .sort((a, b) => a.x - b.x)
      .map((box) => box.text)
      .join(" | "),
  );
}

export function parseSnellvilleOcrBoxes(boxes) {
  const rows = [];
  const header = boxes
    .map((box) => box.text)
    .join(" | ")
    .match(/ISSUED DATES\s*:?\s*\|?\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*THRU\s*\|?\s*(\d{1,2}\/\d{1,2}\/\d{4})/);
  const period =
    header && fixDate(header[1]) && fixDate(header[2])
      ? [fixDate(header[1]), fixDate(header[2])]
      : null;
  const issuedOf = (raw) => {
    const date = fixDate(raw);
    if (date) return !period || (date >= period[0] && date <= period[1]) ? date : null;
    // a stamped-over year: accept only the report period's own year
    const partial = raw?.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{0,3})/);
    if (!partial || !period) return null;
    for (const year of new Set([period[0].slice(0, 4), period[1].slice(0, 4)])) {
      const candidate = `${year}-${partial[1].padStart(2, "0")}-${partial[2].padStart(2, "0")}`;
      if (candidate >= period[0] && candidate <= period[1] && year.startsWith(partial[3])) return candidate;
    }
    return null;
  };
  const pages = [...new Set(boxes.map((box) => box.page))].sort((a, b) => a - b);
  for (const page of pages) {
    const lines = pageLines(boxes.filter((box) => box.page === page));
    // 2003-2006 permit cards
    const cards = lines.map((line, index) => (/Permit\s*ID\s*:/i.test(line) ? index : -1)).filter((index) => index >= 0);
    for (let s = 0; s < cards.length; s += 1) {
      const block = lines.slice(cards[s], s + 1 < cards.length ? cards[s + 1] : lines.length).join(" || ");
      const get = (pattern) => block.match(pattern)?.[1]?.trim() ?? null;
      const realEstateId = get(/Real\s*Estate\s*ID\s*:?\s*\|?\s*([0-9]{4}[A-Z]?\s*[-–]\s*[0-9]{3}[A-Z]?)/i);
      rows.push({
        project: get(/Permit\s*ID\s*:?\s*\|?\s*(\d{2}\s*-\s*\d{3,6})/i)?.replace(/\s+/g, "") ?? null,
        format: "card",
        typeCode: get(/Permit\s*Type\s*:?\s*\|?\s*([^|]+)/i),
        typeDescription: get(/Property\s*Use\s*:?\s*\|?\s*([^|]+)/i),
        description: null,
        address: get(/Property\s*Address\s*:?\s*\|?\s*([^|]+?)\s*(?:\||$)/i)?.replace(/,.*$/, "") ?? null,
        parcel: realEstateId ? realEstateId.replace(/\s*[-–]\s*/, " ") : null,
        applied: null,
        issued: fixDate(get(/Issue\s*Date\s*:?\s*\|?\s*([0-9/\s]{8,12})/i)),
        completed: null,
        status: null,
        reportPeriod: null,
        page,
      });
    }
    // PROJECT MASTER REPORT blocks
    const starts = lines.map((line, index) => (/\bPROJECT\s*:\s*\|?\s*\d{6,8}\b/.test(line) ? index : -1)).filter((index) => index >= 0);
    for (let s = 0; s < starts.length; s += 1) {
      const above = Math.max(0, starts[s] - 1);
      const end = s + 1 < starts.length ? starts[s + 1] - 1 : lines.length;
      // the line just above a PROJECT line can carry its TYPE box (slight skew)
      const aboveIsOwn = above < starts[s] && !/(STATUS|BALANCE|DWELLING|SQUARE)/.test(lines[above]);
      const block = lines.slice(aboveIsOwn ? above : starts[s], end).join(" || ");
      const get = (pattern) => block.match(pattern)?.[1]?.trim() ?? null;
      // OCR sometimes returns Cyrillic look-alikes for T and Y
      const type = block.match(/(?<!DWELLING\s)[TТ][YУ]PE\s*:\s*\|?\s*([A-Z0-9][A-Z0-9 \-/]*?)\s*(?:\||$)\s*([^|]*)/);
      rows.push({
        project: get(/PROJECT\s*:\s*\|?\s*(\d{6,8})/),
        format: "master",
        typeCode: type?.[1]?.trim() ?? null,
        typeDescription: type?.[2]?.trim() || null,
        description: get(/\d{6,8}\s*\|\s*-\s*([^|]+)/) ?? get(/\|\s*-\s*([A-Z][^|]+)/),
        address: get(/PROPER[A-Z]{1,3}\s*:\s*\|?\s*([^|]+?)\s*(?:\||$)/),
        parcel: null,
        applied: fixDate(get(/APPLIED\s+DA[A-Z]{2}\s*:?\s*\|?\s*([0-9/\s]{8,12})/)),
        issued: issuedOf(get(/ISSUED\s+DA[A-Z]{2}\s*:?\s*\|?\s*([0-9/\s]{6,12})/)),
        completed: fixDate(get(/COMPLETION\s+DATE\s*:?\s*\|?\s*([0-9/\s]{8,12})/)),
        status: get(/STATUS\s*:\s*\|?\s*([A-Z]+)/),
        reportPeriod: period,
        page,
      });
    }
  }
  return { rows, period };
}

/**
 * Building-permit lists only: the city publishes land-development lists,
 * summaries and business lists under similar names.
 */
export function isSnellvilleBuildingPermitReport(url) {
  return (
    /issued-building-permits|building-and-development-permitting\/bp-|on-line%20permits|\/uploads\/(BP_|\d{1,2}\.\d{4}\.pdf)/i.test(url) &&
    !/issued-land-development|development-permits|Dev\.Permits|dev%20plans|site%20development|summary|business/i.test(url)
  );
}

/** Attach the document receipt to the rows of one report. */
export function snellvilleReportRows(boxes, manifestEntry) {
  const parsed = parseSnellvilleOcrBoxes(boxes);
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
