import { createHash } from "node:crypto";

import { PermitHttpClient } from "../http.mjs";

/**
 * Shared request rules of the bulk collectors: one request at a time through
 * `PermitHttpClient` (the runtime's own user agent, cookies, minimum delay),
 * `Retry-After` honoured on 429/5xx, and a hard stop on anything that is not
 * the public source answering an anonymous client: 401/403, a login redirect,
 * or a CAPTCHA / bot-challenge page. A stop is never retried or worked
 * around; record the source as blocked in the county catalog.
 */
export class BulkSourceStop extends Error {
  constructor(message, { code, status = null } = {}) {
    super(message);
    this.name = "BulkSourceStop";
    this.code = code ?? "source_blocked";
    this.status = status;
  }
}

const CHALLENGE_PATTERN =
  /cf-chl|challenge-platform|g-recaptcha|hcaptcha|Attention Required|Just a moment\.\.\./i;
const LOGIN_PATTERN = /\/(?:Login|Account\/Log[Oo]n|signin)(?:\.aspx)?(?:[?#/]|$)/;

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function createBulkClient({
  minimumDelayMs = 1500,
  timeoutMs = 120_000,
  fetchImpl,
  client,
} = {}) {
  return (
    client ??
    new PermitHttpClient({
      minimumDelayMs,
      timeoutMs,
      maxAttempts: 1,
      ...(fetchImpl ? { fetchImpl } : {}),
    })
  );
}

/**
 * One polite request. Returns `{response, buffer, text(), attempts}`.
 * `expect: "binary"` skips the challenge-text check on the body.
 */
export async function politeFetch(
  client,
  url,
  options = {},
  { maxAttempts = 5, sleep = defaultSleep, expect = "text", onRetry } = {},
) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response;
    try {
      response = await client.request(url, options);
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts) break;
      await sleep(Math.min(2000 * 2 ** (attempt - 1), 60_000));
      continue;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const finalUrl = response.url || String(url);
    if (response.status === 401 || response.status === 403) {
      throw new BulkSourceStop(
        `Source refused the request with HTTP ${response.status}: ${finalUrl}`,
        { code: "source_access_denied", status: response.status },
      );
    }
    if (LOGIN_PATTERN.test(new URL(finalUrl).pathname)) {
      throw new BulkSourceStop(`Source redirected to a login page: ${finalUrl}`, {
        code: "login_required",
        status: response.status,
      });
    }
    const head = expect === "binary" ? "" : buffer.subarray(0, 20_000).toString("utf8");
    if (CHALLENGE_PATTERN.test(head)) {
      throw new BulkSourceStop(`Source answered with a challenge page: ${finalUrl}`, {
        code: "challenge_page",
        status: response.status,
      });
    }
    if (response.status === 429 || response.status >= 500) {
      lastError = new Error(`HTTP ${response.status} from ${finalUrl}`);
      if (attempt === maxAttempts) break;
      const retryAfter = Number(response.headers.get("retry-after"));
      const wait = Math.max(
        retryAfter > 0 ? retryAfter * 1000 : 0,
        Math.min(2000 * 2 ** (attempt - 1), 60_000),
      );
      onRetry?.({ attempt, status: response.status, waitMs: wait });
      await sleep(wait);
      continue;
    }
    return {
      response,
      buffer,
      finalUrl,
      attempts: attempt,
      text: () => buffer.toString("utf8"),
    };
  }
  throw lastError ?? new Error(`Request failed: ${url}`);
}
