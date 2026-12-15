import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { groupIdxRows, idxDate, readXlsxRows } from "../src/mortgage/compiled-idx.mjs";

function xlsx(rows) {
  const strings = [];
  const ref = (s) => {
    const i = strings.indexOf(s);
    if (i >= 0) return i;
    strings.push(s);
    return strings.length - 1;
  };
  const col = (i) => String.fromCharCode(65 + i);
  const sheetRows = rows
    .map((r, y) => `<row r="${y + 1}">${r.map((v, x) => `<c r="${col(x)}${y + 1}" t="s"><v>${ref(v)}</v></c>`).join("")}</row>`)
    .join("");
  const zip = new AdmZip();
  zip.addFile("xl/worksheets/sheet1.xml", Buffer.from(`<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`));
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  zip.addFile("xl/sharedStrings.xml", Buffer.from(`<sst>${strings.map((s) => `<si><t>${esc(s)}</t></si>`).join("")}</sst>`));
  return zip.toBuffer();
}

const profile = { county: "hancock-wv", state: "WV", requestIdentifierPrefix: "hancock-wv-rec" };
const context = { baseUrl: "https://hancockwv.compiled-technologies.com/", capturedAt: "2026-12-16T00:00:00.000Z" };

describe("Compiled Technologies IDX", () => {
  it("reads the export's first sheet by header", () => {
    const rows = readXlsxRows(
      xlsx([
        ["Date", "Document", "BookPage", "Pages", "Sub", "Name", "Description", "Instrument"],
        ["12/01/2026", "TRUST DEEDS", "915 @ 398", "21", "GRANTOR", "DOE JANE & CO", "Consideration 128,000.00", "202600009439"],
      ]),
    );
    expect(rows).toEqual([
      {
        Date: "12/01/2026",
        Document: "TRUST DEEDS",
        BookPage: "915 @ 398",
        Pages: "21",
        Sub: "GRANTOR",
        Name: "DOE JANE & CO",
        Description: "Consideration 128,000.00",
        Instrument: "202600009439",
      },
    ]);
  });

  it("reads US dates and Excel serial dates", () => {
    expect(idxDate("12/01/2026")).toBe("2026-12-01");
    expect(idxDate("46357")).toBe("2026-12-01");
    expect(idxDate("")).toBeNull();
  });

  it("groups party rows into one record per instrument, both side labels", () => {
    const rows = [
      { Date: "12/01/2026", Document: "TRUST DEED", BookPage: "915 @ 398", Pages: "21", Sub: "GRANTOR", Name: "DOE JANE", Description: "Consideration 128,000.00", Instrument: "1" },
      { Date: "12/01/2026", Document: "TRUST DEED", BookPage: "915 @ 398", Pages: "21", Sub: "GRANTEE", Name: "NEXA LENDING", Description: "Consideration 128,000.00", Instrument: "1" },
      { Date: "12/01/2026", Document: "DEED OF TRUST", BookPage: "662 @ 165", Pages: "14", Sub: "DEBTOR", Name: "ROE JOHN", Description: "Amount 97,549.00", Instrument: "2" },
      { Date: "12/01/2026", Document: "DEED OF TRUST", BookPage: "662 @ 165", Pages: "14", Sub: "CREDITOR", Name: "FIRST BANK", Description: "Amount 97,549.00", Instrument: "2" },
    ];
    const records = groupIdxRows(rows, profile, context);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      requestIdentifier: "hancock-wv-rec:1",
      recordDate: "2026-12-01",
      book: "915",
      page: "398",
      pageCount: 21,
      grantors: ["DOE JANE"],
      grantees: ["NEXA LENDING"],
      consideration: 128000,
    });
    expect(records[1]).toMatchObject({ grantors: ["ROE JOHN"], grantees: ["FIRST BANK"], consideration: 97549 });
  });

  it("keys rows without an instrument number by date, book/page and type", () => {
    const rows = [
      { Date: "12/01/2026", Document: "TRUST DEED", BookPage: "10 @ 20", Sub: "GRANTOR", Name: "A", Instrument: "" },
      { Date: "12/01/2026", Document: "TRUST DEED", BookPage: "10 @ 20", Sub: "GRANTEE", Name: "B", Instrument: "" },
    ];
    const [record] = groupIdxRows(rows, profile, context);
    expect(record.requestIdentifier).toBe("hancock-wv-rec:10-20");
    expect(record.instrumentNumber).toBeNull();
    expect(record.source.partyKey).toBe("2026-12-01|10 @ 20|TRUST DEED");
  });
});
