// E2E extraction: 1-3 docs per county from S3 -> terra (pages 1-3) + MERS pass -> normalized loan record
// plus property address / parcel id / borrower names for linking. Writes out/<county>/<inst>.json locally.
import { execFile } from "node:child_process"; import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, rm, mkdir, readdir } from "node:fs/promises"; import path from "node:path";
const R = new URL("../extract.mjs", import.meta.url).href;
const { MAIN_PROMPT, MERS_PROMPT, cleanMin, luhnValidMin, normalizeExtraction } = await import(R);
const ex = promisify(execFile);
const env = { ...process.env, AWS_PROFILE: "elephant", AWS_REGION: "us-east-2" };
const B = "elephant-mortgage-documents-904370092316", MODEL = "us.openai.gpt-6.1-terra";
const NP = Number(process.env.PAGES || 3);  // pages sent to terra (default 1-3; PAGES=5 for TX)
const BADPAGES = [];
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), "out");
const LINK_PROMPT = MAIN_PROMPT.replace("Output only the JSON object.",
  'Also include these keys: borrower_names (array of every borrower/grantor exactly as printed), property_address (the street address of the mortgaged property as printed, e.g. after "which currently has the address of", or null), parcel_id (any Parcel ID / Tax ID / APN / PIN / Folio / Account number printed for the property, or null), legal_description (the lot/block/subdivision text if shown, max 200 chars, or null).\nOutput only the JSON object.');
async function converse(content) {
  const dir = await mkdtemp("/tmp/cv"); const mf = path.join(dir, "m.json");
  await writeFile(mf, JSON.stringify([{ role: "user", content }]));
  try {
    for (let a = 1; a <= 4; a++) {
      try {
        const out = (await ex("aws", ["bedrock-runtime", "converse", "--model-id", MODEL, "--messages", `file://${mf}`, "--inference-config", '{"maxTokens":4000}', "--additional-model-request-fields", '{"reasoning":{"effort":"low"}}', "--output", "json"], { env, maxBuffer: 1e8 })).stdout;
        const j = JSON.parse(out); const txt = (j.output.message.content.find((c) => c.text) || {}).text || "";
        return JSON.parse(txt.replace(/^```json?|```$/g, "").trim());
      } catch (e) { if (a === 4) throw e; await new Promise((r) => setTimeout(r, 2000 * a)); }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const b64img = async (f) => ({ image: { format: "png", source: { bytes: (await readFile(f)).toString("base64") } } });
async function pages(prefix, files, dir, px) {   // -> local png paths p1..p3 at px
  if (files.includes("document.pdf")) {
    const pdf = path.join(dir, "d.pdf"); await ex("aws", ["s3", "cp", `s3://${B}/${prefix}document.pdf`, pdf, "--quiet"], { env });
    await ex("pdftoppm", ["-png", "-f", "1", "-l", String(NP), "-scale-to", String(px), pdf, path.join(dir, `p${px}`)]);
    return (await readdir(dir)).filter((f) => f.startsWith(`p${px}`) && f.endsWith(".png")).sort().map((f) => path.join(dir, f));
  }
  const out = [];
  for (const n of Array.from({ length: NP }, (_, i) => String(i + 1).padStart(4, "0"))) {
    if (!files.includes(`page-${n}.png`)) continue;
    const f = path.join(dir, `pg${n}-${px}.png`);
    await ex("aws", ["s3", "cp", `s3://${B}/${prefix}page-${n}.png`, f, "--quiet"], { env });
    try { await ex("sips", ["-Z", String(px), f, "--out", f]); out.push(f); } catch { BADPAGES.push(n); }  // some stored pages are server error text, not PNG
  }
  return out;
}
async function one(st, county, year, inst) {
  const prefix = `documents/${st}/${county}/${year}/${inst}/`;
  const files = (await ex("aws", ["s3", "ls", `s3://${B}/${prefix}`], { env })).stdout.split("\n").map((l) => l.trim().split(/\s+/).pop()).filter(Boolean);
  const index = JSON.parse((await ex("aws", ["s3", "cp", `s3://${B}/${prefix}index.json`, "-"], { env, maxBuffer: 1e7 })).stdout);
  const dir = await mkdtemp("/tmp/doc");
  try {
    const p = await pages(prefix, files, dir, 1000); if (!p.length) throw new Error("no pages");
    const raw = await converse([...(await Promise.all(p.map(b64img))), { text: LINK_PROMPT }]);
    let mersPass = "not needed";
    if (!luhnValidMin(cleanMin(raw.mers_min))) {
      mersPass = "failed";
      try {
        const hi = (await pages(prefix, files, dir, 2200))[0];
        const m = await converse([await b64img(hi), { text: MERS_PROMPT }]);
        if (luhnValidMin(cleanMin(m.mers_min))) { raw.mers_min = cleanMin(m.mers_min); mersPass = "recovered"; }
      } catch {}
    }
    const rec = { ...normalizeExtraction(raw), instrument_number: inst, county, state: st, year: Number(year), model: MODEL,
      request_identifier: index.requestIdentifier, record_date: index.recordDate, doc_type: index.docType, source_url: index.sourceUrl,
      document_sha256: index.sha256, borrower_names: raw.borrower_names ?? [], property_address: raw.property_address ?? null,
      parcel_id_on_doc: raw.parcel_id ?? null, legal_description: raw.legal_description ?? null, mers_pass: mersPass, bad_pages_skipped: [...new Set(BADPAGES)], pages_sent: p.length + (mersPass === "not needed" ? 0 : 1), raw };
    await mkdir(path.join(OUT, county), { recursive: true });
    await writeFile(path.join(OUT, county, `${inst}.json`), JSON.stringify(rec, null, 2));
    return rec;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
// args: ST/county/year/inst ...
const jobs = process.argv.slice(2);
await Promise.all(jobs.map(async (j) => {
  const [st, county, year, inst] = j.split("/");
  try { const r = await one(st, county, year, inst); console.log(`OK ${j} amt=${r.loan_amount} lender=${r.lender_name} mers=${r.mers_min} addr=${r.property_address} pid=${r.parcel_id_on_doc} review=${r.needs_review}`); }
  catch (e) { console.log(`ERR ${j} ${String(e.message).slice(0, 300)}`); }
}));
