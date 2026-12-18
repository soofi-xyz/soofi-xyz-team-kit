// Convert a runtime `permit-bulk collect --collector energov-search --keywords` output directory into the
// src/<j>/pages + receipts.jsonl layout normalize.py reads, keeping the raw page bytes and each request body.
// Usage: node runtime_energov_to_src.mjs <runtime out dir> <src/<j> dir> <runtime energov-search.mjs path>
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const [inDir, outDir, modPath] = process.argv.slice(2);
const { energovPermitSearchBody } = await import(path.resolve(modPath));
const summary = JSON.parse(fs.readFileSync(path.join(inDir, "keywords-summary.json"), "utf8"));
fs.mkdirSync(path.join(outDir, "pages"), { recursive: true });
const rec = fs.createWriteStream(path.join(outDir, "receipts.jsonl"));
let pages = 0, mismatched = 0;
for (const o of summary.outcomes) {
  if (o.overWindow) continue;
  const dir = path.join(inDir, o.dir);
  const tpl = JSON.parse(fs.readFileSync(path.join(dir, "request-body.json"), "utf8"));
  const receipts = fs.existsSync(path.join(dir, "receipts.ndjson"))
    ? fs.readFileSync(path.join(dir, "receipts.ndjson"), "utf8").trim().split("\n").filter(Boolean).map(JSON.parse) : [];
  for (const r of receipts) {
    const body = energovPermitSearchBody({ pageSize: tpl.body.PageSize, pageNumber: r.page, keyword: tpl.body.Keyword, exactMatch: tpl.body.ExactMatch });
    if (crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex") !== r.bodySha256) mismatched++;
    const bytes = fs.readFileSync(path.join(dir, r.file));
    const sha = crypto.createHash("sha256").update(bytes).digest("hex");
    if (sha !== r.sha256) throw new Error(`page hash differs: ${dir}/${r.file}`);
    const name = `${path.basename(dir)}-${r.file}`;
    fs.writeFileSync(path.join(outDir, "pages", name), bytes);
    rec.write(JSON.stringify({ file: name, url: r.url, body, sha256: sha, fetched_at: r.fetchedAt, keyword: o.keyword }) + "\n");
    pages++;
  }
}
rec.end(); console.log(JSON.stringify({ pages, body_hash_mismatches: mismatched }));
