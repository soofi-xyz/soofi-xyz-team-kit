/**
 * The IPFS node `elephant-cli upload` sends to, reached the same way (Kubo RPC,
 * same environment), for what PublishGroup checks beyond the CLI's readback:
 * that the archive and tables roots are pinned there, and that the archive is
 * also added as one plain file (the Atlas page's `car`), pinned and served.
 *
 * Environment, as the CLI reads it: `IPFS_API` (default http://127.0.0.1:5001),
 * `IPFS_API_TOKEN` or the three `FILEBASE_*` variables (bearer token
 * base64(ACCESS:SECRET:BUCKET)), and `ELEPHANT_CAR_GATEWAY` (default
 * https://ipfs.filebase.io for rpc.filebase.io, else http://127.0.0.1:8080).
 * `PUBLISH_PIN_WAIT_MS` bounds one wait for a pin or a gateway answer.
 * The token is never logged or returned.
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import path from "node:path";
import { Readable } from "node:stream";

import { envInt } from "./config.ts";

export type IpfsTarget = { api: string; token: string | null; gateway: string };

/** What PublishGroup needs from the node; injectable for tests. */
export type IpfsNode = {
  /** True once the node lists `cid` as recursively pinned; asked until then or the wait ends. */
  pinned(cid: string): Promise<boolean>;
  /** Add and pin one file as UnixFS (CIDv1, raw leaves, 256 KiB chunks); returns its CID. */
  addFile(file: string): Promise<string>;
  /** The first `length` bytes the gateway serves for `cid`, or null when it serves nothing within the wait. */
  firstBytes(
    cid: string,
    length: number,
  ): Promise<{ bytes: Uint8Array; total: number | null; gatewayUrl: string } | null>;
};

const set = (env: NodeJS.ProcessEnv, name: string) => {
  const value = env[name]?.trim();
  return value ? value : null;
};

/** The node and gateway `elephant-cli upload` uses for the same environment. */
export function ipfsTarget(env: NodeJS.ProcessEnv = process.env): IpfsTarget {
  const api = (set(env, "IPFS_API") ?? "http://127.0.0.1:5001").replace(/\/+$/, "");
  const access = set(env, "FILEBASE_ACCESS_KEY");
  const secret = set(env, "FILEBASE_SECRET_KEY");
  const bucket = set(env, "FILEBASE_BUCKET");
  const filebase = access && secret && bucket ? Buffer.from(`${access}:${secret}:${bucket}`).toString("base64") : null;
  const hosted = new URL(api).host === "rpc.filebase.io";
  const gateway = set(env, "ELEPHANT_CAR_GATEWAY") ?? (hosted ? "https://ipfs.filebase.io" : "http://127.0.0.1:8080");
  return { api, token: set(env, "IPFS_API_TOKEN") ?? filebase, gateway: gateway.replace(/\/+$/, "") };
}

/**
 * POST /api/v0/<call>, optionally with one file as a streamed multipart field;
 * returns Kubo's JSON lines. node:http(s), not fetch: fetch gives up on a
 * response whose headers take over five minutes, and an add of a large file
 * can take longer than that to answer.
 */
async function rpc(target: IpfsTarget, call: string, file: string | null, timeoutMs: number): Promise<Record<string, unknown>[]> {
  const boundary = `----oracle-publish-${Date.now().toString(16)}`;
  const head = file
    ? `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${path.basename(file)}"\r\nContent-Type: application/octet-stream\r\n\r\n`
    : "";
  const tail = file ? `\r\n--${boundary}--\r\n` : "";
  const length = file ? Buffer.byteLength(head) + (await stat(file)).size + Buffer.byteLength(tail) : 0;
  const headers: Record<string, string> = { "content-length": String(length) };
  if (file) headers["content-type"] = `multipart/form-data; boundary=${boundary}`;
  if (target.token) headers.authorization = `Bearer ${target.token}`;
  const url = new URL(`${target.api}/api/v0/${call}`);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request(url, { method: "POST", headers, signal: AbortSignal.timeout(timeoutMs) }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
    if (!file) {
      req.end();
      return;
    }
    req.write(head);
    const body = createReadStream(file);
    body.on("error", reject);
    body.on("end", () => req.end(tail));
    body.pipe(req, { end: false });
  });
  const name = call.split("?")[0];
  if (status < 200 || status >= 300) throw new Error(`${name}: HTTP ${status} ${text.slice(0, 200)}`);
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** Read up to `length` bytes of a response body, then stop reading it. */
async function head(body: Response["body"], length: number): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const chunks: Buffer[] = [];
  let have = 0;
  for await (const chunk of Readable.fromWeb(body as never) as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    have += chunk.length;
    if (have >= length) break;
  }
  return Buffer.concat(chunks).subarray(0, length);
}

export function ipfsNode(
  target: IpfsTarget = ipfsTarget(),
  options: { waitMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): IpfsNode {
  const waitMs = options.waitMs ?? envInt("PUBLISH_PIN_WAIT_MS", 20 * 60_000);
  const pollMs = options.pollMs ?? 30_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const until = async <T>(check: () => Promise<T | null>): Promise<T | null> => {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const found = await check();
      if (found !== null || Date.now() >= deadline) return found;
      await sleep(pollMs);
    }
  };
  return {
    async pinned(cid) {
      const listed = await until(async () => {
        try {
          const [ls] = await rpc(target, `pin/ls?arg=${cid}&type=recursive`, null, 60_000);
          return (ls?.Keys as Record<string, unknown> | undefined)?.[cid] ? true : null;
        } catch {
          // Kubo answers a root it does not pin with an error; keep asking until the wait ends.
          return null;
        }
      });
      return listed === true;
    },
    async addFile(file) {
      const lines = await rpc(
        target,
        "add?pin=true&cid-version=1&raw-leaves=true&chunker=size-262144",
        file,
        6 * 60 * 60_000,
      );
      const cid = lines.at(-1)?.Hash;
      if (typeof cid !== "string" || !/^b[a-z2-7]+$/.test(cid)) throw new Error("add returned no CIDv1");
      return cid;
    },
    async firstBytes(cid, length) {
      const gatewayUrl = `${target.gateway}/ipfs/${cid}`;
      return until(async () => {
        try {
          const res = await fetch(gatewayUrl, {
            headers: { range: `bytes=0-${Math.max(length - 1, 0)}` },
            signal: AbortSignal.timeout(5 * 60_000),
          });
          if (!res.ok) {
            await res.body?.cancel();
            return null;
          }
          const total = Number(/\/(\d+)$/.exec(res.headers.get("content-range") ?? "")?.[1] ?? Number.NaN);
          const bytes = await head(res.body, length);
          return { bytes, total: Number.isFinite(total) ? total : null, gatewayUrl };
        } catch {
          return null;
        }
      });
    },
  };
}
