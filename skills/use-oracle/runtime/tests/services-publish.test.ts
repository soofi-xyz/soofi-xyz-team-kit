import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type IpfsNode, ipfsNode, ipfsTarget } from "../services/lib/ipfs-node.ts";
import {
  cidDigest,
  type Decision,
  parsePublishRequest,
  type PublishIO,
  type PublishState,
  runPublish,
  sameCid,
} from "../services/lib/publish-flow.ts";
import { COUNTY, createSandbox, JOB, type Sandbox } from "./services-helpers.ts";

const IDENTITY = { binary: "elephant-cli", version: "2.0.0-fake", commit: "abcdef1" };
const CAR_FILE_CID = "bafybeicarfilecarfilecarfilecarfilecarfilecarfilecarfile";

/** A node that pins everything and serves the added CAR file as it is on disk, unless told otherwise. */
function fakeNode(options: { pinned?: (cid: string) => boolean; serve?: "same" | "other" | "none" } = {}) {
  const added: string[] = [];
  const node: IpfsNode = {
    pinned: async (cid) => options.pinned?.(cid) ?? true,
    addFile: async (file) => {
      added.push(file);
      return CAR_FILE_CID;
    },
    firstBytes: async (cid, length) => {
      if (options.serve === "none") return null;
      const handle = await open(added.at(-1)!, "r");
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, 0);
      const size = (await handle.stat()).size;
      await handle.close();
      const bytes = options.serve === "other" ? Buffer.from("not the archive") : buffer.subarray(0, bytesRead);
      return { bytes, total: size, gatewayUrl: `https://gateway.example/ipfs/${cid}` };
    },
  };
  return { node, added };
}

function harness(decide: (state: PublishState, calls: () => Promise<string[]>) => Promise<Decision>, sandbox: Sandbox) {
  let state: PublishState = { phase: "validating-group" };
  const phases: string[] = [];
  const io: PublishIO = {
    run: async (_name, action) => action(),
    setState: (patch) => {
      state = { ...state, ...patch };
      if (patch.phase) phases.push(patch.phase);
    },
    awaitDecision: () =>
      decide(state, async () => (await sandbox.calls()).map((call) => call.command)),
  };
  return { io, phases, state: () => state };
}

describe("PublishGroup sequence", () => {
  let sandbox: Sandbox;
  let request: ReturnType<typeof parsePublishRequest>;

  beforeEach(async () => {
    sandbox = await createSandbox();
    const groupDir = path.join(sandbox.dataDir, "groups", COUNTY, JOB, "county");
    await mkdir(groupDir, { recursive: true });
    await writeFile(path.join(groupDir, "P-1.zip"), "zip-1");
    await writeFile(path.join(groupDir, "P-2.zip"), "zip-2");
    request = parsePublishRequest(
      {
        county: COUNTY,
        jobId: JOB,
        group: "county",
        groupDir: `groups/${COUNTY}/${JOB}/county`,
        atlasPage: path.join(sandbox.root, "atlas", "counties", "GA", `${COUNTY}.json`),
        state: "ga",
        fips: "13067",
      },
      `${COUNTY}-county-${JOB}`,
    );
  });
  afterEach(async () => {
    await sandbox.cleanup();
  });

  it("validates, hashes, validates the CAR and exports tables before approval, and uploads nothing before approve", async () => {
    await mkdir(path.dirname(request.atlasPage), { recursive: true });
    await writeFile(request.atlasPage, JSON.stringify({ county: COUNTY, groups: { existing: {} } }));
    const original = await readFile(request.atlasPage, "utf8");
    const { io, phases, state } = harness(async (current, calls) => {
      expect(current.phase).toBe("awaiting-approval");
      expect(await calls()).toEqual(["validate", "hash", "validate", "export-tables"]);
      // Pre-approval: the Atlas checkout is untouched; the entry is staged.
      expect(await readFile(request.atlasPage, "utf8")).toBe(original);
      expect(current.atlasPage).toMatchObject({ target: request.atlasPage, applied: false });
      const staged = JSON.parse(await readFile(current.atlasPage!.staged, "utf8"));
      expect(Object.keys(staged.groups).sort()).toHaveLength(2);
      return { approved: true, approvedBy: "reviewer", groupDigest: current.groupDigest!, at: "2026-11-25T00:00:00Z" };
    }, sandbox);
    const { node, added } = fakeNode();
    const result = await runPublish(io, request, IDENTITY, node);
    expect(result.status).toBe("uploaded");
    expect(added).toEqual([state().car!.path]);
    expect((await sandbox.calls()).map((call) => call.command)).toEqual([
      "validate",
      "hash",
      "validate",
      "export-tables",
      "upload",
      "upload",
    ]);
    expect(phases).toEqual([
      "validating-group",
      "hashing",
      "validating-car",
      "exporting-tables",
      "awaiting-approval",
      "uploading",
      "verifying-uploads",
      "applying-atlas-page",
      "uploaded",
    ]);
    expect(state().uploads?.car.verified).toBe(true);
    const page = JSON.parse(await readFile(request.atlasPage, "utf8"));
    expect(page.county).toBe(COUNTY);
    expect(Object.keys(page.groups)).toContain("existing");
    expect(Object.keys(page.groups)).toHaveLength(2);
    // The group gets the archive as one CAR file (`car`), next to its root.
    expect(page.groups.county).toMatchObject({ cid: state().car!.root, car: CAR_FILE_CID });
    expect(page.groups.existing).toEqual({});
    expect(state().carFile).toMatchObject({ cid: CAR_FILE_CID, gatewayUrl: `https://gateway.example/ipfs/${CAR_FILE_CID}` });
    expect(result.carFile?.cid).toBe(CAR_FILE_CID);
    expect(state().atlasPage).toMatchObject({ applied: true });
    expect(state().atlasPage!.stagedSha256).not.toBe(null);
    const exportCall = (await sandbox.calls()).find((call) => call.command === "export-tables")!;
    const staged = path.join(sandbox.dataDir, "publish", COUNTY, JOB, "county", "atlas", "counties", "GA", `${COUNTY}.json`);
    expect(exportCall.args).toEqual(
      expect.arrayContaining(["--atlas-page", staged, "--county", COUNTY, "--state", "GA", "--fips", "13067"]),
    );
    expect(exportCall.args).not.toContain(request.atlasPage);
  });

  it("leaves the Atlas checkout untouched when rejected, and refuses a page changed after export", async () => {
    const rejected = harness(async () => ({ approved: false, reason: "no", at: "t" }), sandbox);
    await runPublish(rejected.io, request, IDENTITY);
    await expect(readFile(request.atlasPage, "utf8")).rejects.toThrow();

    const changed = harness(async (current) => {
      await mkdir(path.dirname(request.atlasPage), { recursive: true });
      await writeFile(request.atlasPage, "{\"edited\":true}");
      return { approved: true, approvedBy: "reviewer", groupDigest: current.groupDigest!, at: "t" };
    }, sandbox);
    await expect(runPublish(changed.io, request, IDENTITY, fakeNode().node)).rejects.toThrow("apply-atlas-page failed");
    expect(changed.state().phase).toBe("failed");
    expect(await readFile(request.atlasPage, "utf8")).toBe("{\"edited\":true}");
  });

  const approve = async (current: PublishState): Promise<Decision> => ({
    approved: true,
    approvedBy: "reviewer",
    groupDigest: current.groupDigest!,
    at: "t",
  });

  it("accepts Elephant CLI 2 upload documents, which carry the read-back gateway URL and no verdict", async () => {
    process.env.FAKE_UPLOAD_SHAPE = "cli2";
    const { io, state } = harness(approve, sandbox);
    await expect(runPublish(io, request, IDENTITY, fakeNode().node)).resolves.toMatchObject({ status: "uploaded" });
    expect(state().uploads?.car).toMatchObject({ verified: true, cid: state().car!.root });
  });

  it("fails closed when an upload reports no readback evidence", async () => {
    process.env.FAKE_UPLOAD_SHAPE = "no-readback";
    const { node, added } = fakeNode();
    const { io, state } = harness(approve, sandbox);
    await expect(runPublish(io, request, IDENTITY, node)).rejects.toThrow("upload-car failed");
    expect(state().phase).toBe("failed");
    expect(added).toEqual([]);
    await expect(readFile(request.atlasPage, "utf8")).rejects.toThrow();
  });

  it("refuses the Atlas page while the archive or tables root is not pinned", async () => {
    for (const root of ["archive", "tables"] as const) {
      const { io, state } = harness(approve, sandbox);
      const unpinned = (cid: string) => cid === (root === "archive" ? state().car?.root : state().tables?.root);
      const { node, added } = fakeNode({ pinned: (cid) => !unpinned(cid) });
      await expect(runPublish(io, request, IDENTITY, node)).rejects.toThrow(`${root} root`);
      expect(state().phase).toBe("verifying-uploads");
      expect(added).toEqual([]);
      await expect(readFile(request.atlasPage, "utf8")).rejects.toThrow();
    }
  });

  it("refuses the Atlas page when the CAR file is not served, not pinned, or served with other bytes", async () => {
    const cases = [
      [fakeNode({ serve: "none" }), "does not serve the CAR file"],
      [fakeNode({ pinned: (cid) => cid !== CAR_FILE_CID }), `CAR file ${CAR_FILE_CID} is not pinned`],
      [fakeNode({ serve: "other" }), "car-file failed"],
    ] as const;
    for (const [{ node }, message] of cases) {
      const { io, state } = harness(approve, sandbox);
      await expect(runPublish(io, request, IDENTITY, node)).rejects.toThrow(message);
      expect(state().carFile).toBeUndefined();
      await expect(readFile(request.atlasPage, "utf8")).rejects.toThrow();
    }
  });

  it("never uploads when rejected", async () => {
    const { io, phases } = harness(async () => ({ approved: false, reason: "privacy review", at: "t" }), sandbox);
    const result = await runPublish(io, request, IDENTITY);
    expect(result).toMatchObject({ status: "rejected", reason: "privacy review" });
    expect((await sandbox.calls()).map((call) => call.command)).not.toContain("upload");
    expect(phases.at(-1)).toBe("rejected");
  });

  it("fails closed when the approved digest differs from the validated group", async () => {
    const { io, state } = harness(
      async () => ({ approved: true, approvedBy: "reviewer", groupDigest: "0".repeat(64), at: "t" }),
      sandbox,
    );
    await expect(runPublish(io, request, IDENTITY)).rejects.toThrow("approval failed");
    expect(state().phase).toBe("failed");
    expect((await sandbox.calls()).map((call) => call.command)).not.toContain("upload");
  });

  it("fails before hashing when the group does not validate", async () => {
    await writeFile(path.join(request.groupDir, "INVALID"), "x");
    const { io, state } = harness(async () => {
      throw new Error("must not reach approval");
    }, sandbox);
    await expect(runPublish(io, request, IDENTITY)).rejects.toThrow("validate-group failed");
    expect(state().phase).toBe("failed");
    expect((await sandbox.calls()).map((call) => call.command)).toEqual(["validate"]);
  });

  it("validates the request and the workflow key", () => {
    const base = {
      county: COUNTY,
      jobId: JOB,
      group: "county",
      groupDir: `groups/${COUNTY}/${JOB}/county`,
      atlasPage: `/atlas/counties/GA/${COUNTY}.json`,
      state: "GA",
      fips: "13067",
    };
    expect(() => parsePublishRequest(base, "wrong-key")).toThrow("key must be");
    expect(() => parsePublishRequest({ ...base, fips: "1306" })).toThrow("fips");
    expect(() => parsePublishRequest({ ...base, atlasPage: "counties/GA/x.json" })).toThrow("atlasPage");
    expect(() => parsePublishRequest({ ...base, groupDir: "../outside" })).toThrow("groupDir");
    expect(() => parsePublishRequest({ ...base, group: "County Group" })).toThrow("group");
    expect(() => parsePublishRequest({ ...base, group: "seed" })).toThrow("never published as its own group");
  });

  it("compares CIDs by multihash digest across codecs", () => {
    // Same sha2-256 digest under raw (0x55) and dag-json (0x0129) codecs.
    const raw = "bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
    const digest = cidDigest(raw)!;
    expect(digest).toMatch(/^1220[a-f0-9]{64}$/);
    const bytes = Buffer.concat([Buffer.from([0x01, 0xa9, 0x02]), Buffer.from(digest, "hex")]);
    const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
    let bits = 0;
    let value = 0;
    let text = "b";
    for (const byte of bytes) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        text += alphabet[(value >> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) text += alphabet[(value << (5 - bits)) & 31];
    expect(sameCid(raw, text)).toBe(true);
    expect(sameCid(raw, "bafkreiaaaa")).toBe(false);
  });
});

describe("IPFS node for publication", () => {
  it("resolves the node and gateway the way elephant-cli upload does", () => {
    expect(ipfsTarget({})).toEqual({ api: "http://127.0.0.1:5001", token: null, gateway: "http://127.0.0.1:8080" });
    const filebase = ipfsTarget({
      IPFS_API: "https://rpc.filebase.io/",
      FILEBASE_ACCESS_KEY: "k",
      FILEBASE_SECRET_KEY: "s",
      FILEBASE_BUCKET: "b",
    });
    expect(filebase).toEqual({
      api: "https://rpc.filebase.io",
      token: Buffer.from("k:s:b").toString("base64"),
      gateway: "https://ipfs.filebase.io",
    });
    expect(ipfsTarget({ IPFS_API_TOKEN: "t", ELEPHANT_CAR_GATEWAY: "https://gw.example/" })).toMatchObject({
      token: "t",
      gateway: "https://gw.example",
    });
  });

  it("lists pins, streams an added file and reads its first bytes back over Kubo RPC and the gateway", async () => {
    const sandbox = await createSandbox();
    const file = path.join(sandbox.root, "archive.car");
    await writeFile(file, "CARv1-bytes-of-the-archive");
    const seen: Array<{ url: string; auth?: string; body: string; range?: string }> = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        seen.push({ url: req.url!, auth: req.headers.authorization, body: Buffer.concat(chunks).toString(), range: req.headers.range });
        if (req.url!.startsWith("/api/v0/pin/ls?arg=bafypinned")) {
          res.end(JSON.stringify({ Keys: { bafypinned: { Type: "recursive" } } }));
        } else if (req.url!.startsWith("/api/v0/pin/ls")) {
          res.statusCode = 500;
          res.end(JSON.stringify({ Message: "path is not pinned" }));
        } else if (req.url!.startsWith("/api/v0/add")) {
          res.end(`${JSON.stringify({ Name: "archive.car", Hash: "bafybeiadded", Size: "26" })}\n`);
        } else if (req.url === "/ipfs/bafybeiadded") {
          res.statusCode = 206;
          res.setHeader("content-range", "bytes 0-4/26");
          res.end("CARv1");
        } else {
          res.statusCode = 404;
          res.end();
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const node = ipfsNode({ api: origin, token: "secret", gateway: origin }, { waitMs: 0, sleep: async () => {} });
      expect(await node.pinned("bafypinned")).toBe(true);
      expect(await node.pinned("bafymissing")).toBe(false);
      expect(await node.addFile(file)).toBe("bafybeiadded");
      const add = seen.find((call) => call.url.startsWith("/api/v0/add"))!;
      expect(add.url).toBe("/api/v0/add?pin=true&cid-version=1&raw-leaves=true&chunker=size-262144");
      expect(add.auth).toBe("Bearer secret");
      expect(add.body).toContain('filename="archive.car"');
      expect(add.body).toContain("CARv1-bytes-of-the-archive");
      const served = await node.firstBytes("bafybeiadded", 5);
      expect(Buffer.from(served!.bytes).toString()).toBe("CARv1");
      expect(served).toMatchObject({ total: 26, gatewayUrl: `${origin}/ipfs/bafybeiadded` });
      expect(seen.at(-1)!.range).toBe("bytes=0-4");
      expect(await node.firstBytes("bafyunknown", 5)).toBe(null);
    } finally {
      server.close();
      await sandbox.cleanup();
    }
  });

  it("passes --decode-source-documents to export-tables and --chunk-bytes 2g to CAR upload only, with env opt-outs", async () => {
    const sandbox = await createSandbox();
    try {
      const groupDir = path.join(sandbox.dataDir, "groups", COUNTY, JOB, "county");
      await mkdir(groupDir, { recursive: true });
      await writeFile(path.join(groupDir, "P-1.zip"), "zip-1");
      const req = parsePublishRequest(
        {
          county: COUNTY,
          jobId: JOB,
          group: "county",
          groupDir: `groups/${COUNTY}/${JOB}/county`,
          atlasPage: path.join(sandbox.root, "atlas", "counties", "GA", `${COUNTY}.json`),
          state: "ga",
          fips: "13067",
        },
        `${COUNTY}-county-${JOB}`,
      );
      const { io } = harness(
        async (current) => ({
          approved: true,
          approvedBy: "reviewer",
          groupDigest: current.groupDigest!,
          at: "2026-12-09T00:00:00Z",
        }),
        sandbox,
      );
      const { node } = fakeNode();
      const first = await runPublish(io, req, IDENTITY, node);
      expect(first.status).toBe("uploaded");
      const calls = await sandbox.calls();
      const exportCall = calls.find((call) => call.command === "export-tables")!;
      expect(exportCall.args).toContain("--decode-source-documents");
      const uploads = calls.filter((call) => call.command === "upload");
      expect(uploads).toHaveLength(2);
      // CAR upload uses --chunk-bytes 2g; tables directory upload must not pass --chunk-bytes.
      expect(uploads[0]!.args).toEqual(expect.arrayContaining(["--chunk-bytes", "2g"]));
      expect(uploads[1]!.args).not.toContain("--chunk-bytes");

      // Opt-outs via county-scoped env vars
      process.env.DECODE_SOURCE_DOCUMENTS_TESTCOUNTY = "0";
      process.env.UPLOAD_CHUNK_BYTES_TESTCOUNTY = "off";
      await sandbox.clearCalls();
      const { io: io2 } = harness(
        async (current) => ({
          approved: true,
          approvedBy: "reviewer",
          groupDigest: current.groupDigest!,
          at: "2026-12-09T00:00:00Z",
        }),
        sandbox,
      );
      const { node: node2 } = fakeNode();
      const second = await runPublish(io2, req, IDENTITY, node2);
      expect(second.status).toBe("uploaded");
      const calls2 = await sandbox.calls();
      expect(calls2.find((call) => call.command === "export-tables")!.args).not.toContain("--decode-source-documents");
      const uploads2 = calls2.filter((call) => call.command === "upload");
      expect(uploads2[0]!.args).not.toContain("--chunk-bytes");
    } finally {
      await sandbox.cleanup();
    }
  });
});
