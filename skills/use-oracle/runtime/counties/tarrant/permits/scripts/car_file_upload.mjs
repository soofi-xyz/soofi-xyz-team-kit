import { statSync, writeFileSync } from 'node:fs';
import { filebaseS3 } from './scripts/s3.mjs';
// Upload the plain archive CAR to Filebase S3 (key cars/…). Run from an Atlas checkout; needs FILEBASE_* in the env.
// Usage: node car_file_upload.mjs <archive root CID> <archive.car>
const [root, file] = process.argv.slice(2);
if (!root || !file) { console.error('usage: node car_file_upload.mjs <archive root CID> <archive.car>'); process.exit(2); }
const key = `cars/TX-tarrant-property_improvement-${root}.car`;
const bucket = process.env.FILEBASE_BUCKET;
const s3 = filebaseS3(process.env, { log: (m) => console.log(m) });
const size = statSync(file).size;
for (let attempt = 1; ; attempt++) {
  try {
    const ok = await s3.uploadFile(bucket, key, file, { metadata: { 'atlas-root': root }, partBytes: 64 * 1024 * 1024, parallel: 4, completeTimeoutMs: 120 * 60_000 });
    console.log(`uploaded: ${ok.parts} part(s), ${ok.size} bytes`);
    break;
  } catch (e) {
    const h = await s3.headObject(bucket, key).catch(() => undefined);
    console.log(`attempt ${attempt} failed: ${e.message.split('\n')[0]}; present=${!!h}`);
    if (h && h.size === size) break;
    if (attempt >= 3) throw e;
    await new Promise((r) => setTimeout(r, 60_000));
  }
}
let h;
for (let i = 0; i < 40; i++) {
  h = await s3.headObject(bucket, key);
  console.log(`head ${i}: cid=${h?.metadata?.cid ?? '?'} status=${h?.metadata?.['pinning-status'] ?? '?'}`);
  if (h?.metadata?.cid && h.metadata['pinning-status'] === 'pinned') break;
  await new Promise((r) => setTimeout(r, 30_000));
}
writeFileSync('../car-file-upload.json', JSON.stringify({ key, root, size, car: h?.metadata?.cid, pinningStatus: h?.metadata?.['pinning-status'] }, null, 2));