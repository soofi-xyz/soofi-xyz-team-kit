import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import AdmZip from "adm-zip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { archivePermitHarvest, type PermitParcelStatus } from "../services/lib/permit-steps.ts";
import {
  archivePrefix,
  archivePrepare,
  captureIdOf,
  excludedReason,
  type LocalFile,
  MAX_CAPTURE_FILES,
  planParts,
  redactRequest,
  setMultipartLimits,
  setPrepareArchiveClient,
} from "../services/lib/prepare-archive.ts";
import {
  archiveContext,
  BACKFILL_AREAS,
  backfillCounty,
  uploadFolder,
} from "../services/lib/prepare-backfill.ts";

/** In-memory S3 honouring If-None-Match: * on PUT, answering HEAD. */
function fakeS3() {
  const objects = new Map<string, string>();
  const uploads = new Map<string, Map<number, string>>();
  const multipartKeys: string[] = [];
  let calls = 0;
  const client = {
    async send(command: { constructor: { name: string }; input: { Key: string; Body?: unknown; IfNoneMatch?: string } }) {
      calls += 1;
      const { Key, Body, IfNoneMatch } = command.input;
      if (command.constructor.name === "HeadObjectCommand") {
        if (objects.has(Key)) return {};
        throw Object.assign(new Error("not found"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });
      }
      const name = command.constructor.name;
      if (name === "CreateMultipartUploadCommand") {
        const id = `u${uploads.size + 1}`;
        uploads.set(id, new Map());
        return { UploadId: id };
      }
      if (name === "UploadPartCommand") {
        const { UploadId, PartNumber } = command.input as unknown as { UploadId: string; PartNumber: number };
        let text = "";
        for await (const chunk of Body as AsyncIterable<Buffer>) text += chunk.toString();
        uploads.get(UploadId)!.set(PartNumber, text);
        return { ETag: `"${PartNumber}"` };
      }
      if (name === "AbortMultipartUploadCommand") {
        uploads.delete((command.input as unknown as { UploadId: string }).UploadId);
        return {};
      }
      if (name === "CompleteMultipartUploadCommand") {
        const { UploadId } = command.input as unknown as { UploadId: string };
        if (IfNoneMatch === "*" && objects.has(Key)) {
          throw Object.assign(new Error("exists"), { name: "PreconditionFailed", $metadata: { httpStatusCode: 412 } });
        }
        const parts = [...uploads.get(UploadId)!.entries()].sort(([a], [b]) => a - b);
        objects.set(Key, parts.map(([, text]) => text).join(""));
        multipartKeys.push(Key);
        uploads.delete(UploadId);
        return {};
      }
      if (IfNoneMatch === "*" && objects.has(Key)) {
        throw Object.assign(new Error("exists"), { name: "PreconditionFailed", $metadata: { httpStatusCode: 412 } });
      }
      let text = "";
      if (Buffer.isBuffer(Body)) text = Body.toString();
      else for await (const chunk of Body as AsyncIterable<Buffer>) text += chunk.toString();
      objects.set(Key, text);
      return {};
    },
  };
  return { objects, client: client as never, calls: () => calls, multipartKeys, uploads };
}

const receipts = (objects: Map<string, string>) =>
  [...objects.entries()]
    .filter(([key]) => key.endsWith("/receipt.json"))
    .map(([key, body]) => ({ key, receipt: JSON.parse(body) }));

async function put(file: string, body: string | Buffer = "x") {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
}

describe("prepare archive", () => {
  it("builds the prefix of every kind", () => {
    const base = { state: "fl", county: "duval" };
    expect(archivePrefix({ ...base, source: "appraisal", kind: "properties", parcelId: "001234-0000" }))
      .toBe("prepare/fl/duval/appraisal/properties/001234-0000");
    expect(archivePrefix({ ...base, source: "permits-jacksonville", kind: "bulk" }))
      .toBe("prepare/fl/duval/permits-jacksonville/bulk");
    expect(archivePrefix({ ...base, source: "publish", kind: "derived" })).toBe("prepare/fl/duval/publish/derived");
    expect(archivePrefix({ ...base, source: "appraisal", kind: "derived", parcelId: "1/2" }))
      .toMatch(/^prepare\/fl\/duval\/appraisal\/derived\/properties\/1_2-[0-9a-f]{12}$/);
    expect(archivePrefix({ ...base, source: "recorder-acclaim", kind: "documents", instrument: "2024012345" }))
      .toBe("prepare/fl/duval/recorder-acclaim/documents/2024012345");
    expect(() => archivePrefix({ ...base, source: "x", kind: "documents" })).toThrow(/instrument/);
    expect(() => archivePrefix({ ...base, source: "x", kind: "bulk", instrument: "1" })).toThrow(/instrument/);
    expect(() => archivePrefix({ ...base, source: "x", kind: "bulk", parcelId: "1" })).toThrow();
    expect(() => archivePrefix({ state: "FL", county: "duval", source: "appraisal", kind: "bulk" })).toThrow();
    expect(() => archivePrefix({ ...base, source: "appraisal", kind: "properties" })).toThrow();
    expect(() => archivePrefix({ ...base, source: "appraisal", kind: "properties", parcelKey: "a/b" })).toThrow();
  });

  it("captureId matches `sha256sum | LC_ALL=C sort -k2 | sha256sum`", () => {
    const files = [
      { name: "b.json", sha256: "b".repeat(64) },
      { name: "a.html", sha256: "a".repeat(64) },
    ];
    const expected = createHash("sha256")
      .update(`${"a".repeat(64)}  a.html\n${"b".repeat(64)}  b.json\n`)
      .digest("hex");
    expect(captureIdOf(files)).toBe(expected);
  });

  it("drops secret headers from the stored request", () => {
    expect(redactRequest({ url: "https://x", headers: { Cookie: "s", Accept: "text/html" } }))
      .toEqual({ url: "https://x", headers: { Accept: "text/html" } });
  });

  it("keeps secrets and temp files out, nothing else", () => {
    for (const name of [".env", ".env.local", "cookies.json", "Cookies", "session.json", "auth.json", "access-token.txt",
      "storageState.json", "chrome-profile/Default/x", "user-data-dir/a", "id.pem", "Local State"]) {
      expect(excludedReason(name), name).toBe("secret");
    }
    for (const name of [".capture-abc/page.html", "capture.zip.123.ab12.tmp", "big.csv.part"]) {
      expect(excludedReason(name), name).toBe("temp");
    }
    for (const name of ["capture.zip", "page.full.html.gz", "transformed.zip", "linked-permits.jsonl", "raw/j/abc.json",
      "ready.json", "logs/run.log", "windows/20240101-20240131.jsonl", "document.pdf"]) {
      expect(excludedReason(name), name).toBeNull();
    }
  });

  it("uploads files then the receipt, and a repeat changes nothing", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "prepare-archive-"));
    await writeFile(path.join(dir, "page.html"), "<html>1</html>");
    await writeFile(path.join(dir, "owner.json"), "{}");
    const { objects, client } = fakeS3();
    const target = { state: "fl", county: "duval", source: "appraisal", kind: "properties" as const, parcelId: "1/2" };
    const files = [
      { name: "page.html", path: path.join(dir, "page.html") },
      { name: "owner.json", path: path.join(dir, "owner.json") },
    ];
    const first = await archivePrepare(target, files, { capturedAt: "2026-12-01T00:00:00Z", tool: "test" }, { client, bucket: "b" });
    expect(first.uploaded).toBe(2);
    expect([...objects.keys()].at(-1)).toBe(`${first.prefix}/receipt.json`);
    const receipt = JSON.parse(objects.get(`${first.prefix}/receipt.json`)!);
    expect(receipt).toMatchObject({ parcelId: "1/2", captureId: first.captureId, capturedAt: "2026-12-01T00:00:00.000Z" });

    const second = await archivePrepare(target, files, { capturedAt: "2026-12-02T00:00:00Z", tool: "test" }, { client, bucket: "b" });
    expect(second).toMatchObject({ prefix: first.prefix, uploaded: 0, existing: 2 });
    expect(JSON.parse(objects.get(`${first.prefix}/receipt.json`)!).capturedAt).toBe("2026-12-01T00:00:00.000Z");
    await rm(dir, { recursive: true, force: true });
  });

  it("sends files above the PutObject limit as a multipart upload, once", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "prepare-archive-"));
    const big = "0123456789".repeat(25);
    await writeFile(path.join(dir, "county.car"), big);
    await writeFile(path.join(dir, "small.json"), "{}");
    const { objects, client, multipartKeys, uploads } = fakeS3();
    setMultipartLimits({ threshold: 100, partBytes: 64 });
    try {
      const target = { state: "ga", county: "cobb", source: "publish", kind: "derived" as const };
      const files = [
        { name: "county.car", path: path.join(dir, "county.car") },
        { name: "small.json", path: path.join(dir, "small.json") },
      ];
      const first = await archivePrepare(target, files, { capturedAt: "2026-12-01T00:00:00Z", tool: "test" }, { client, bucket: "b" });
      expect(first.uploaded).toBe(2);
      expect(multipartKeys).toEqual([`${first.prefix}/county.car`]);
      expect(objects.get(`${first.prefix}/county.car`)).toBe(big);
      expect(uploads.size).toBe(0);
      const receipt = JSON.parse(objects.get(`${first.prefix}/receipt.json`)!);
      expect(receipt.files.find((f: { name: string }) => f.name === "county.car").sha256).toBe(
        createHash("sha256").update(big).digest("hex"),
      );
      objects.delete(`${first.prefix}/receipt.json`);
      const again = await archivePrepare(target, files, { capturedAt: "2026-12-01T00:00:00Z", tool: "test" }, { client, bucket: "b" });
      expect(again).toMatchObject({ uploaded: 0, existing: 2 });
      expect(multipartKeys).toHaveLength(1);
    } finally {
      setMultipartLimits(null);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("writes derived and document receipt fields", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "prepare-archive-"));
    await put(path.join(dir, "transformed.zip"), "t");
    await put(path.join(dir, "document.pdf"), "%PDF");
    const { objects, client } = fakeS3();
    const derived = await archivePrepare(
      { state: "ga", county: "cobb", source: "appraisal", kind: "derived", parcelId: "16 0001 0001" },
      [{ name: "transformed.zip", path: path.join(dir, "transformed.zip") }],
      {
        capturedAt: "2026-11-26T00:00:00Z",
        tool: "test",
        run: "full-20261126",
        localPath: "artifacts/appraisal/cobb/full-20261126/16_0001_0001-abc",
        derivedFrom: ["prepare/ga/cobb/appraisal/properties/x/y"],
      },
      { client, bucket: "b" },
    );
    expect(derived.prefix).toMatch(/^prepare\/ga\/cobb\/appraisal\/derived\/properties\/16_0001_0001-[0-9a-f]{12}\/[0-9a-f]{64}$/);
    expect(JSON.parse(objects.get(`${derived.prefix}/receipt.json`)!)).toMatchObject({
      kind: "derived",
      parcelId: "16 0001 0001",
      run: "full-20261126",
      localPath: "artifacts/appraisal/cobb/full-20261126/16_0001_0001-abc",
      derivedFrom: ["prepare/ga/cobb/appraisal/properties/x/y"],
      instrument: null,
    });
    const document = await archivePrepare(
      { state: "ga", county: "cobb", source: "recorder-landmark", kind: "documents", instrument: "2024-012345" },
      [{ name: "document.pdf", path: path.join(dir, "document.pdf") }],
      { capturedAt: "2026-11-26T00:00:00Z", tool: "test", docType: "SECURITY DEED", recordedDate: "2024-03-01", pages: 12 },
      { client, bucket: "b" },
    );
    expect(document.prefix).toMatch(/^prepare\/ga\/cobb\/recorder-landmark\/documents\/2024-012345\/[0-9a-f]{64}$/);
    expect(JSON.parse(objects.get(`${document.prefix}/receipt.json`)!)).toMatchObject({
      kind: "documents",
      instrument: "2024-012345",
      instrumentKey: "2024-012345",
      docType: "SECURITY DEED",
      recordedDate: "2024-03-01",
      pages: 12,
      parcelId: null,
    });
    await rm(dir, { recursive: true, force: true });
  });

  it("refuses a capture over the file limit and refuses secret names", async () => {
    const many = Array.from({ length: MAX_CAPTURE_FILES + 1 }, (_, i) => ({ name: `f${i}`, path: "/dev/null" }));
    await expect(
      archivePrepare({ state: "fl", county: "duval", source: "publish", kind: "derived" }, many, { capturedAt: "2026-12-01T00:00:00Z", tool: "t" }),
    ).rejects.toThrow(/split/);
    await expect(
      archivePrepare({ state: "fl", county: "duval", source: "x", kind: "bulk" }, [{ name: "cookies.json", path: "/dev/null" }], { capturedAt: "2026-12-01T00:00:00Z", tool: "t" }),
    ).rejects.toThrow(/secret/);
  });

  it("splits a big folder by subfolder, then into byte-ordered chunks", () => {
    const file = (name: string): LocalFile => ({ name, path: `/x/${name}`, bytes: 1, mtimeMs: 0 });
    const files = [
      ...Array.from({ length: 3 }, (_, i) => file(`loose-${i}.json`)),
      ...Array.from({ length: 8 }, (_, i) => file(`tables/t${i}.parquet`)),
      ...Array.from({ length: 25 }, (_, i) => file(`cars/${String(i).padStart(2, "0")}.car`)),
      ...Array.from({ length: 4 }, (_, i) => file(`cars/sub/${i}.car`)),
    ].sort((a, b) => (a.name < b.name ? -1 : 1));
    expect(planParts(files, 100)).toHaveLength(1);
    const parts = planParts(files, 10);
    expect(parts.map((part) => [part.path, part.files.length])).toEqual([
      [".", 3],
      ["cars#1", 10],
      ["cars#2", 10],
      ["cars#3", 5],
      ["cars/sub", 4],
      ["tables", 8],
    ]);
    expect(parts.flatMap((part) => part.files.map((entry) => entry.name)).sort()).toEqual(files.map((entry) => entry.name).sort());
  });

  it("archives a split folder as parts with their own receipts", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "prepare-archive-"));
    for (let i = 0; i < 5; i += 1) await put(path.join(dir, "a", `${i}.car`), `a${i}`);
    for (let i = 0; i < 3; i += 1) await put(path.join(dir, "b", `${i}.car`), `b${i}`);
    const { objects, client } = fakeS3();
    const ctx = archiveContext({ county: "duval", state: "fl", client, maxFiles: 4, log: () => {} });
    await uploadFolder(ctx, { state: "fl", county: "duval", source: "publish", kind: "derived", dir, tool: "t", run: "job-1" });
    const parts = receipts(objects).map(({ receipt }) => receipt);
    expect(parts).toHaveLength(3);
    expect(parts.map((receipt) => receipt.part.path).sort()).toEqual(["a#1", "a#2", "b"]);
    expect(parts.every((receipt) => receipt.part.count === 3 && receipt.run === "job-1")).toBe(true);
    expect(parts.flatMap((receipt) => receipt.files.map((entry: { name: string }) => entry.name)).sort()).toEqual(
      ["a/0.car", "a/1.car", "a/2.car", "a/3.car", "a/4.car", "b/0.car", "b/1.car", "b/2.car"],
    );
    await rm(dir, { recursive: true, force: true });
  });

  it("upload --each takes a document's instrument from its JSON or folder name", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "prepare-archive-"));
    await put(path.join(dir, "folder-a", "document.pdf"), "%PDF-a");
    await put(path.join(dir, "folder-a", "index.json"), JSON.stringify({ instrumentNumber: "2023-1", docType: "MTG", recordDate: "2023-01-02", pageCount: 3 }));
    await put(path.join(dir, "2023-2", "page-1.png"), "p1");
    await put(path.join(dir, "2023-2", "page-2.png"), "p2");
    const { objects, client } = fakeS3();
    const ctx = archiveContext({ county: "clark", state: "nv", client, log: () => {} });
    await uploadFolder(ctx, { state: "nv", county: "clark", source: "recorder-acclaim", kind: "documents", dir, tool: "t", each: true });
    const found = receipts(objects).map(({ key, receipt }) => ({ key, receipt }));
    expect(found.map(({ receipt }) => [receipt.instrument, receipt.docType, receipt.recordedDate, receipt.pages]).sort()).toEqual([
      ["2023-1", "MTG", "2023-01-02", 3],
      ["2023-2", null, null, 2],
    ]);
    expect(found.every(({ key }) => /^prepare\/nv\/clark\/recorder-acclaim\/documents\/2023-[12]\/[0-9a-f]{64}\/receipt\.json$/.test(key))).toBe(true);
    await rm(dir, { recursive: true, force: true });
  });
});

describe("prepare archive: runtime permit harvest and backfill", () => {
  let root = "";
  let dataDir = "";
  const saved = { DATA_DIR: process.env.DATA_DIR, PERMIT_BULK_DIR_TESTCOUNTY: process.env.PERMIT_BULK_DIR_TESTCOUNTY, COUNTY_STATE_TESTCOUNTY: process.env.COUNTY_STATE_TESTCOUNTY };
  const county = "testcounty";
  const job = "full-20261126";

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "prepare-backfill-"));
    dataDir = path.join(root, "data");
    process.env.DATA_DIR = dataDir;
    process.env.COUNTY_STATE_TESTCOUNTY = "FL";
    delete process.env.PERMIT_BULK_DIR_TESTCOUNTY;
  });
  afterEach(async () => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    setPrepareArchiveClient(null);
    await rm(root, { recursive: true, force: true });
  });

  /** One permit parcel: raw/extracted/status under jurisdiction `city`, plus the parcel status. */
  async function permitParcel(parcelId: string, harvestStatus: string, mode?: string) {
    const jobDir = path.join(dataDir, "artifacts", "permits", county, job);
    const key = createHash("sha256").update(parcelId).digest("hex").slice(0, 24);
    await put(path.join(jobDir, "raw", "city", `${key}.json`), JSON.stringify({ ...(mode ? { mode } : {}), references: [], parcel: parcelId }));
    await put(path.join(jobDir, "extracted", "city", `${key}.json`), JSON.stringify({ records: [] }));
    await put(path.join(jobDir, "status", "city", `${key}.json`), JSON.stringify({ status: harvestStatus }));
    const status = {
      schemaVersion: "oracle.permit-parcel-status.v1",
      county,
      jobId: job,
      parcel_id: parcelId,
      parcelKey: parcelId,
      requestedParcelIdentifier: parcelId,
      jurisdictionKey: "city",
      adapterKey: "accela",
      harvestStatus,
      parcelReason: null,
      permitCount: 0,
      linkedCount: 0,
      unlinkedCount: 0,
      permits: [],
      transientFailures: 0,
      artifacts: {
        raw: `artifacts/permits/${county}/${job}/raw/city/${key}.json`,
        extracted: `artifacts/permits/${county}/${job}/extracted/city/${key}.json`,
        status: `artifacts/permits/${county}/${job}/status/city/${key}.json`,
      },
      completedAt: "2026-11-26T00:00:00Z",
    };
    await put(path.join(jobDir, "status", `${parcelId}.json`), JSON.stringify(status));
    return status as unknown as PermitParcelStatus;
  }

  it("runtime archives every finished harvest: done, blocked, failed and bulk-linked", async () => {
    const { objects, client } = fakeS3();
    setPrepareArchiveClient(client);
    const statuses = [
      await permitParcel("P1", "done"),
      await permitParcel("P2", "blocked"),
      await permitParcel("P3", "failed"),
      await permitParcel("P4", "done", "bulk-linked"),
    ];
    for (const status of statuses) expect(await archivePermitHarvest(status)).toMatch(/^prepare\/fl\/testcounty\/permits-city\/properties\//);
    const found = receipts(objects).map(({ receipt }) => receipt);
    const raw = found.filter((receipt) => receipt.kind === "properties");
    expect(raw.map((receipt) => [receipt.parcelId, receipt.harvestStatus, receipt.harvestMode]).sort()).toEqual([
      ["P1", "done", "live"],
      ["P2", "blocked", "live"],
      ["P3", "failed", "live"],
      ["P4", "done", "bulk-linked"],
    ]);
    expect(raw[0].files[0].name).toMatch(/^raw\/city\/[0-9a-f]{24}\.json$/);
    const derived = found.filter((receipt) => receipt.kind === "derived");
    expect(derived).toHaveLength(4);
    for (const receipt of derived) {
      expect(receipt.files.map((entry: { name: string }) => entry.name.split("/")[0]).sort()).toEqual(["extracted", "status", "status"]);
      expect(receipt.derivedFrom[0]).toMatch(/^prepare\/fl\/testcounty\/permits-city\/properties\//);
      expect(receipt.localPath).toBe(`artifacts/permits/${county}/${job}`);
      expect(receipt.run).toBe(job);
    }
    // Idempotent: archiving again writes nothing new.
    const before = objects.size;
    for (const status of statuses) await archivePermitHarvest(status);
    expect(objects.size).toBe(before);
  });

  /** A small DATA_DIR with every folder kind the backfill knows, plus secrets and temp files. */
  async function fakeDataDir() {
    const parcelDir = path.join(dataDir, "artifacts", "appraisal", county, job, "P1");
    const zip = new AdmZip();
    zip.addFile("property_seed.json", Buffer.from(JSON.stringify({ parcel_id: "P1", source_http_request: { method: "GET", url: "https://x/P1", headers: { Cookie: "s" } } })));
    await mkdir(parcelDir, { recursive: true });
    zip.writeZip(path.join(parcelDir, "capture.zip"));
    await put(path.join(parcelDir, "page.full.html.gz"), "full");
    await put(path.join(parcelDir, "capture-receipt.json"), "{}");
    await put(path.join(parcelDir, "transformed.zip"), "t");
    await put(path.join(parcelDir, "transformed.meta.json"), "{}");
    await put(path.join(parcelDir, "ready.json"), JSON.stringify({ parcel_id: "P1" }));
    await put(path.join(parcelDir, "eligibility.json"), "{}");
    await put(path.join(parcelDir, ".capture-abc", "partial.html"), "temp");
    await put(path.join(parcelDir, "cookies.json"), "secret");
    // A parcel without capture.zip or parcel id: keyed by its folder.
    await put(path.join(dataDir, "artifacts", "appraisal", county, job, "P2", "dead.json"), "{}");

    await permitParcel("P1", "done");
    await permitParcel("P2", "blocked");
    await permitParcel("P3", "done", "bulk-linked");
    const permitJob = path.join(dataDir, "artifacts", "permits", county, job);
    await put(path.join(permitJob, "raw", "city", "orphan.json"), "{}");
    await put(path.join(permitJob, "status", "P9.json"), JSON.stringify({ parcel_id: "P9", harvestStatus: "not_eligible", artifacts: { raw: null } }));
    await put(path.join(permitJob, "eligible", "slice-1.json"), "[]");
    await put(path.join(permitJob, "harvest-summary.json"), "{}");
    await put(path.join(dataDir, "permit-bulk", county, "city", "linked-permits.jsonl"), "{}\n");
    await put(path.join(dataDir, "permit-bulk", county, "city", "summary.json"), "{}");
    process.env.PERMIT_BULK_DIR_TESTCOUNTY = `permit-bulk/${county}`;

    const recorderJob = path.join(dataDir, "artifacts", "mortgage-window", county, "idx-1");
    await put(path.join(recorderJob, "windows", "20240101-20240131.jsonl"), "{}\n");
    await put(path.join(recorderJob, "windows", "20240101-20240131.ready.json"), "{}");
    await put(path.join(recorderJob, "windows", "20240201-20240229.jsonl"), "{}\n");
    await put(path.join(recorderJob, "2024-000123", "document.pdf"), "%PDF");
    await put(path.join(recorderJob, "2024-000123", "index.json"), JSON.stringify({ instrumentNumber: "2024-000123", docType: "MTG", recordDate: "2024-01-05", pageCount: 4 }));
    await put(path.join(recorderJob, "manifest.json"), "{}");

    await put(path.join(dataDir, "bulk", county, "cama", "2026-11-01", "parcels.csv"), "a,b\n");
    await put(path.join(dataDir, "publish", county, job, "county", "tables", "t.parquet"), "pq");
    await put(path.join(dataDir, "publish", county, job, "county", "cars", "1.car"), "car");
    await put(path.join(dataDir, "groups", county, job, "county", "g.json"), "{}");
    await put(path.join(dataDir, "seeds", `${county}.csv`), "parcel_id\nP1\n");
    await put(path.join(dataDir, "seeds", "othercounty.csv"), "parcel_id\nZ\n");
    await put(path.join(dataDir, "runs", county, job, "state.json"), "{}");
    await put(path.join(dataDir, "runs", county, job, "session.json"), "secret");
    await put(path.join(dataDir, "logs", county, "run.log"), "log");
    await put(path.join(dataDir, "logs", county, ".env"), "SECRET=1");
    await put(path.join(dataDir, "artifacts", "bbb", county, "profiles.jsonl"), "{}\n");
  }

  const backfill = async (client: never, dryRun = false) => {
    const ctx = archiveContext({ county, dryRun, client, parallel: 4, log: () => {} });
    await backfillCounty(ctx, { areas: new Set(BACKFILL_AREAS), recorderVendor: "landmark" });
    return ctx.summary;
  };

  it("dry run plans everything and writes nothing", async () => {
    await fakeDataDir();
    const { objects, client, calls } = fakeS3();
    const summary = await backfill(client, true);
    expect(calls()).toBe(0);
    expect(objects.size).toBe(0);
    expect(summary.dryRun).toBe(true);
    expect(summary.totals.captures).toBeGreaterThan(10);
    expect(summary.totals.uploaded).toBe(0);
  });

  it("backfill archives every folder kind, keeps secrets and temp out, and is idempotent", async () => {
    await fakeDataDir();
    const { objects, client } = fakeS3();
    const summary = await backfill(client);
    expect(summary.failed).toEqual([]);
    const keys = [...objects.keys()];
    const found = receipts(objects).map(({ receipt }) => receipt);
    const by = (source: string, kind: string) => found.filter((receipt) => receipt.source === source && receipt.kind === kind);

    // Appraisal: source files in properties, the rest in derived.
    const [source] = by("appraisal", "properties").filter((receipt) => receipt.parcelId === "P1");
    expect(source.files.map((entry: { name: string }) => entry.name)).toEqual(["capture-receipt.json", "capture.zip", "page.full.html.gz"]);
    expect(source.request).toEqual({ method: "GET", url: "https://x/P1", headers: {} });
    const derived = by("appraisal", "derived").find((receipt) => receipt.parcelId === "P1");
    expect(derived.files.map((entry: { name: string }) => entry.name)).toEqual(["eligibility.json", "ready.json", "transformed.meta.json", "transformed.zip"]);
    expect(derived.derivedFrom).toEqual([`prepare/fl/${county}/appraisal/properties/P1/${source.captureId}`]);
    expect(by("appraisal", "derived").find((receipt) => receipt.parcelKey === "P2")).toMatchObject({ parcelId: null, parcelKey: "P2" });

    // Permits: every raw (any status/mode) per parcel, orphans as bulk, the rest derived.
    expect(by("permits-city", "properties").map((receipt) => [receipt.parcelId, receipt.harvestStatus, receipt.harvestMode]).sort()).toEqual([
      ["P1", "done", "live"],
      ["P2", "blocked", "live"],
      ["P3", "done", "bulk-linked"],
    ]);
    expect(by("permits-city", "derived").filter((receipt) => receipt.parcelId)).toHaveLength(3);
    expect(by("permits-city", "bulk")[0].files.map((entry: { name: string }) => entry.name)).toEqual(["raw/city/orphan.json"]);
    expect(by("permits", "derived").flatMap((receipt) => receipt.files.map((entry: { name: string }) => entry.name)).sort()).toEqual([
      "eligible/slice-1.json",
      "harvest-summary.json",
      "status/P9.json",
    ]);
    const snapshot = by("permits-city", "derived").find((receipt) => receipt.localPath === `permit-bulk/${county}/city`);
    expect(snapshot.files.map((entry: { name: string }) => entry.name)).toEqual(["linked-permits.jsonl", "summary.json"]);

    // Recorder: windows as bulk, documents by instrument, the rest derived.
    expect(by("recorder-landmark", "bulk").map((receipt) => receipt.notes).sort()).toEqual(["index window 20240101-20240131", "index window 20240201-20240229"]);
    expect(by("recorder-landmark", "documents")).toHaveLength(1);
    expect(by("recorder-landmark", "documents")[0]).toMatchObject({ instrument: "2024-000123", docType: "MTG", recordedDate: "2024-01-05", pages: 4 });
    expect(keys.some((key) => key.startsWith(`prepare/fl/${county}/recorder-landmark/documents/2024-000123/`))).toBe(true);
    expect(by("recorder-landmark", "derived")[0].files.map((entry: { name: string }) => entry.name)).toEqual(["manifest.json"]);

    // County-wide.
    expect(by("cama", "bulk")[0].files.map((entry: { name: string }) => entry.name)).toEqual(["parcels.csv"]);
    expect(by("publish", "derived")[0]).toMatchObject({ run: job, localPath: `publish/${county}/${job}/county`, derivedFrom: ["appraisal", "permits-city"] });
    expect(by("groups", "derived")).toHaveLength(1);
    expect(by("seeds", "derived")[0].files.map((entry: { name: string }) => entry.name)).toEqual([`${county}.csv`]);
    expect(by("runs", "derived")[0].files.map((entry: { name: string }) => entry.name)).toEqual(["state.json"]);
    expect(by("logs", "derived")[0].files.map((entry: { name: string }) => entry.name)).toEqual(["run.log"]);
    expect(by("bbb", "derived")).toHaveLength(1);
    // The snapshot is archived once, under its jurisdiction, not again as "other".
    expect(found.some((receipt) => receipt.source === "permit-bulk")).toBe(false);

    // Secrets and temp never leave.
    expect(keys.some((key) => /cookies|\.capture-|session\.json|\/\.env/.test(key))).toBe(false);
    expect(summary.excluded).toMatchObject({ secret: 3, temp: 1 });
    expect(summary.captures["properties appraisal"]).toMatchObject({ captures: 1 });
    expect(Object.keys(summary.captures)).toEqual(expect.arrayContaining(["derived publish", "documents recorder-landmark", "bulk cama"]));

    // Re-run: nothing new.
    const before = objects.size;
    const again = await backfill(client);
    expect(objects.size).toBe(before);
    expect(again.totals.uploaded).toBe(0);
    expect(again.totals.captures).toBe(summary.totals.captures);
  });

  it("--only restricts areas and kinds", async () => {
    await fakeDataDir();
    const { objects, client } = fakeS3();
    const ctx = archiveContext({ county, client, kinds: ["derived"], log: () => {} });
    await backfillCounty(ctx, { areas: new Set(["appraisal"] as const) });
    const found = receipts(objects).map(({ receipt }) => receipt);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((receipt) => receipt.source === "appraisal" && receipt.kind === "derived")).toBe(true);
  });
});
