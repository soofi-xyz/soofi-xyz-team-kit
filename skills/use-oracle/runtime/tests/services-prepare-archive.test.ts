import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  archivePrefix,
  archivePrepare,
  captureIdOf,
  redactRequest,
} from "../services/lib/prepare-archive.ts";

/** In-memory S3 honouring If-None-Match: *. */
function fakeS3() {
  const objects = new Map<string, string>();
  const client = {
    async send(command: { input: { Key: string; Body: unknown; IfNoneMatch?: string } }) {
      const { Key, Body, IfNoneMatch } = command.input;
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
  return { objects, client: client as never };
}

describe("prepare archive", () => {
  it("builds the per-property and bulk prefixes", () => {
    expect(archivePrefix({ state: "fl", county: "duval", source: "appraisal", kind: "properties", parcelId: "001234-0000" }))
      .toBe("prepare/fl/duval/appraisal/properties/001234-0000");
    expect(archivePrefix({ state: "fl", county: "duval", source: "permits-jacksonville", kind: "bulk" }))
      .toBe("prepare/fl/duval/permits-jacksonville/bulk");
    expect(() => archivePrefix({ state: "FL", county: "duval", source: "appraisal", kind: "bulk" })).toThrow();
    expect(() => archivePrefix({ state: "fl", county: "duval", source: "appraisal", kind: "properties" })).toThrow();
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
  });
});
