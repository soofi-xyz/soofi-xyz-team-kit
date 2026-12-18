// Build and upload the full tables CAR (tables block + Parquet parts + archive blocks), the way
// Atlas's transferTablesViaS3 does, from local files. Usage:
//   node tables_full_car.mjs <tables-dir> <archive.car> <out.car> [--upload] [--skip-build]
// Run from an Atlas checkout (imports ./scripts/*.mjs); --upload needs FILEBASE_* in the environment.
import { createHash } from 'node:crypto';
import { readFileSync, createReadStream, statSync } from 'node:fs';
import { join } from 'node:path';
import { CarBlockIterator } from '@ipld/car';
import * as dagJson from '@ipld/dag-json';
import { varint } from 'multiformats';
import { CID } from 'multiformats/cid';
import * as raw from 'multiformats/codecs/raw';
import { create as digestOf } from 'multiformats/hashes/digest';
import { sha256 } from 'multiformats/hashes/sha2';
import { openCar, createCarFile } from './scripts/car-file.mjs';
import { CHUNK_BYTES, LINKS_PER_NODE } from './scripts/unixfs.mjs';
import { filebaseS3 } from './scripts/s3.mjs';
import { pinStatus } from './scripts/filebase.mjs';

const [tablesDir, archiveCar, outCar] = process.argv.slice(2);
const upload = process.argv.includes('--upload');

// UnixFS (kubo add --cid-version=1 --raw-leaves), same encoding as scripts/unixfs.mjs, emitting blocks.
const hashCid = (code, bytes) => CID.createV1(code, digestOf(sha256.code, createHash('sha256').update(bytes).digest()));
const uv = (n) => [...varint.encodeTo(n, new Uint8Array(varint.encodingLength(n)))];
const field = (key, bytes) => [key, ...uv(bytes.length), ...bytes];
function unixfsBlocks(bytes, put) {
  let nodes = [];
  for (let at = 0; at < bytes.length || at === 0; at += CHUNK_BYTES) {
    const chunk = bytes.subarray(at, at + CHUNK_BYTES);
    const cid = hashCid(raw.code, chunk);
    put(cid, chunk);
    nodes.push({ cid, fileBytes: chunk.length, dagBytes: chunk.length });
  }
  while (nodes.length > 1) {
    const next = [];
    for (let i = 0; i < nodes.length; i += LINKS_PER_NODE) {
      const children = nodes.slice(i, i + LINKS_PER_NODE);
      const fileBytes = children.reduce((t, c) => t + c.fileBytes, 0);
      const data = [0x08, 2, 0x18, ...uv(fileBytes), ...children.flatMap((c) => [0x20, ...uv(c.fileBytes)])];
      const links = children.flatMap((c) => field(0x12, [...field(0x0a, c.cid.bytes), ...field(0x12, []), 0x18, ...uv(c.dagBytes)]));
      const block = Uint8Array.from([...links, ...field(0x0a, data)]);
      const cid = hashCid(0x70, block);
      put(cid, block);
      next.push({ cid, fileBytes, dagBytes: block.length + children.reduce((t, c) => t + c.dagBytes, 0) });
    }
    nodes = next;
  }
  return nodes[0].cid;
}

const tcar = await openCar(join(tablesDir, 'tables.car'));
const [rootCid] = await tcar.getRoots();
const root = CID.asCID(rootCid) ?? CID.parse(String(rootCid));
const tablesBytes = (await tcar.get(root)).bytes;
await tcar.close();
const tables = dagJson.decode(tablesBytes);
const countyRoot = CID.asCID(tables.county_root).toString();
console.log(`tables root ${root}, county_root ${countyRoot}`);

const skipBuild = process.argv.includes('--skip-build');
const seen = new Set();
const writer = skipBuild ? { put() {}, blocks: 'skipped', close() {} } : createCarFile(outCar, root);
if (!skipBuild) {
const put = (cid, bytes) => {
  const k = cid.toString();
  if (seen.has(k)) return;
  seen.add(k);
  writer.put(cid, bytes);
};
try {
  put(root, tablesBytes);
  for (const name of Object.keys(tables.tables).sort()) {
    const parts = tables.tables[name].parts;
    if (parts.length !== 1) throw new Error(`${name}: expected 1 part, got ${parts.length}`);
    const bytes = readFileSync(join(tablesDir, name, 'part-00000.parquet'));
    if (bytes.length !== parts[0].bytes) throw new Error(`${name}: size ${bytes.length} != ${parts[0].bytes}`);
    const got = unixfsBlocks(bytes, put).toString();
    const want = CID.asCID(parts[0].cid).toString();
    if (got !== want) throw new Error(`${name}: part CID ${got} != ${want}`);
    console.log(`part ${name}: ${want} OK`);
  }
  const it = await CarBlockIterator.fromIterable(createReadStream(archiveCar));
  const [aroot] = await it.getRoots();
  if (String(aroot) !== countyRoot) throw new Error(`archive CAR root ${aroot} != county_root ${countyRoot}`);
  let n = 0;
  for await (const { cid, bytes } of it) {
    put(cid, bytes);
    if (++n % 250000 === 0) console.log(`archive blocks ${n}`);
  }
  console.log(`archive blocks ${n}`);
} finally {
  writer.close();
}
}
console.log(`wrote ${outCar}: ${writer.blocks} blocks, ${statSync(outCar).size} bytes`);

if (upload) {
  const bucket = process.env.FILEBASE_BUCKET;
  const key = `import/TX-tarrant-property_improvement-tables-full-${root}.car`;
  const s3 = filebaseS3(process.env, { log: (m) => console.log(m) });
  for (let attempt = 1; ; attempt++) {
    console.log(`uploading to s3 key ${key} with import=car (attempt ${attempt})`);
    try {
      const ok = await s3.uploadFile(bucket, key, outCar, { metadata: { import: 'car', 'atlas-root': root.toString() }, partBytes: 64 * 1024 * 1024, parallel: 4, completeTimeoutMs: 120 * 60_000 });
      console.log(`uploaded: ${ok.parts} part(s), ${ok.size} bytes`);
      break;
    } catch (e) {
      const h = await s3.headObject(bucket, key).catch(() => undefined);
      console.log(`upload attempt ${attempt} failed: ${e.message.split('\n')[0]}; object present=${!!h} size=${h?.size ?? '-'}`);
      if (h && h.size === statSync(outCar).size) break;
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 60_000));
    }
  }
  for (let i = 0; i < 60; i++) {
    const st = await pinStatus(root.toString(), { buckets: [] });
    const h = await s3.headObject(bucket, key).catch(() => undefined);
    console.log(`pin check ${i}: pinned=${st.pinned} status=${h?.metadata?.['pinning-status'] ?? '?'} cid=${h?.metadata?.cid ?? '?'}`);
    if (st.pinned) break;
    if (h?.metadata?.['pinning-status'] === 'failed') throw new Error('Filebase pinning failed');
    await new Promise((r) => setTimeout(r, 30_000));
  }
}
