// engine/src/kernel/web/fetch.ts
// The single governed web-egress path (§1.2 of the S7 plan). Fail-closed at
// every step, ledgered on every deny AND every success. This is NOT the SDK
// sandbox's network wall (that stays deniedDomains:["*"] for the model's own
// Bash/WebFetch) — this runs in-process in the runner and is the only way
// external content reaches the model, so it enforces its own allowlist,
// size cap, secret scan, redirect re-validation, and quarantine fence.

import { appendLedger } from "../control/ledger.js";
import { containsSecret } from "../memory/gate.js";
import { wrapUntrusted } from "../agent/quarantine.js";
import { hostAllowed, loadWebAllowlist } from "./allowlist.js";

export const MAX_FETCH_BYTES = 1_048_576; // 1 MiB
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 3;

export interface GovernedFetchDeps {
  fetchImpl?: typeof fetch;
}

export interface GovernedFetchResult {
  fenced: string;
  url: string;
  host: string;
  bytes: number;
}

/** Thrown on every deny path. `reason` is the deterministic, ledgered code
 *  (`scheme` | `domain` | `size` | `secret` | `redirect` | `network`) — never
 *  derived from model output, always asserted in tests against the ledger. */
export class WebFetchDeniedError extends Error {
  constructor(
    public reason: "scheme" | "domain" | "size" | "secret" | "redirect" | "network",
    message: string,
  ) {
    super(message);
    this.name = "WebFetchDeniedError";
  }
}

function deny(
  reason: WebFetchDeniedError["reason"],
  now: string,
  detail: string,
): never {
  appendLedger({ type: "web-fetch-denied", detail, payload: { reason } }, now);
  throw new WebFetchDeniedError(reason, detail);
}

/** Reads a fetch Response body under a hard byte cap. Prefers streaming via
 *  the WHATWG reader (aborts as soon as the cap is exceeded, regardless of
 *  what Content-Length claims — a lying/malicious server cannot force
 *  unbounded buffering) and falls back to `res.text()` for minimal fakes
 *  that don't provide a stream body. */
async function readBodyCapped(res: Response, cap: number): Promise<string> {
  const body = res.body as ReadableStream<Uint8Array> | null | undefined;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > cap) {
          await reader.cancel().catch(() => {});
          throw new RangeError("body exceeds cap");
        }
        chunks.push(value);
      }
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
  }
  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > cap) throw new RangeError("body exceeds cap");
  return text;
}

/**
 * Fetches `url` through the deny-by-default allowlist, https-only, size-capped,
 * secret-scanned, redirect-re-validated governed path, and returns the
 * content wrapped in the untrusted-content quarantine fence. Every deny and
 * every success is ledgered. `deps.fetchImpl` is injectable so the test
 * suite never touches the real network.
 */
export async function governedWebFetch(
  url: string,
  now: string,
  deps?: GovernedFetchDeps,
): Promise<GovernedFetchResult> {
  const fetchImpl = deps?.fetchImpl ?? fetch;
  let current = url;

  for (let hop = 0; ; hop++) {
    if (hop > MAX_REDIRECTS) deny("redirect", now, `too many redirects following ${url}`);

    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      deny("scheme", now, `invalid URL: ${current}`);
    }
    if (parsed.protocol !== "https:") {
      deny("scheme", now, `non-https scheme rejected: ${parsed.protocol} (${current})`);
    }

    const host = parsed.hostname;
    if (!hostAllowed(loadWebAllowlist(), host)) {
      deny("domain", now, `host not allowlisted: ${host}`);
    }

    // The OUTBOUND url is itself an egress channel: `?leak=<secret>` in a query
    // string exfiltrates to an allowlisted host and would otherwise be recorded
    // as only a bare hostname. Scan the full URL before the request leaves.
    if (containsSecret(current)) {
      deny("secret", now, `refusing to fetch a URL that carries a secret (host ${host})`);
    }

    const res = await fetchImpl(current, {
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) deny("redirect", now, `redirect with no Location header from ${host}`);
      current = new URL(location, current).toString();
      continue; // next iteration re-validates the NEW host before any further access
    }

    let text: string;
    try {
      text = await readBodyCapped(res, MAX_FETCH_BYTES);
    } catch (e) {
      // Only a RangeError is a genuine cap violation. An abort/timeout or a
      // socket reset is a NETWORK failure — labelling it "size" would write a
      // false ledger reason. Keep the reasons truthful.
      if (e instanceof RangeError) {
        deny("size", now, `response body from ${host} exceeds ${MAX_FETCH_BYTES} bytes`);
      }
      deny("network", now, `fetch from ${host} failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    if (containsSecret(text)) {
      deny("secret", now, `refusing to return secret-bearing content from ${host}`);
    }

    const bytes = Buffer.byteLength(text, "utf8");
    const fenced = wrapUntrusted(current, text);
    appendLedger({ type: "web-fetch", detail: host, payload: { host, bytes } }, now);
    return { fenced, url: current, host, bytes };
  }
}
