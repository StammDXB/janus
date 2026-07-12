// engine/src/kernel/web/allowlist.ts
// Deny-by-default host allowlist for the single governed web-egress path
// (kernel/web/fetch.ts). Pure read + pure match; no network, no ledger here.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ensureControlHome, webAllowlistPath } from "../control/paths.js";

export interface WebAllowlist {
  allow: string[];
}

const EMPTY_ALLOWLIST: WebAllowlist = { allow: [] };

/** Loads the allowlist from the control plane. Missing or corrupt file
 *  fails CLOSED to an empty allowlist (deny-by-default), never throws. */
export function loadWebAllowlist(): WebAllowlist {
  const p = webAllowlistPath();
  if (!existsSync(p)) return { allow: [] };
  try {
    const raw = JSON.parse(readFileSync(p, "utf8")) as Partial<WebAllowlist>;
    const allow = Array.isArray(raw.allow) ? raw.allow.filter((x): x is string => typeof x === "string") : [];
    return { allow };
  } catch {
    return { ...EMPTY_ALLOWLIST };
  }
}

/** Persists the allowlist to the control plane (0700 dir, via ensureControlHome).
 *  CLI-only writer (`janus web allow`) — the tool/fetch path only ever reads. */
export function saveWebAllowlist(list: WebAllowlist): void {
  ensureControlHome();
  writeFileSync(webAllowlistPath(), JSON.stringify(list, null, 2) + "\n");
}

/** True if `host` matches an allowlist entry: exact match, or a `*.suffix`
 *  wildcard entry matching any subdomain of `suffix` (not the bare suffix
 *  itself unless it is also listed exactly). Case-insensitive. */
export function hostAllowed(list: WebAllowlist, host: string): boolean {
  const h = host.toLowerCase();
  return list.allow.some((pattern) => {
    const p = pattern.toLowerCase();
    // Bare "*" is an explicit OPEN-WEB match-all — the operator opting out of
    // the host allowlist entirely. Deny-by-default still holds when "*" is
    // absent, and the structural web defenses (https-only, size cap, secret
    // scan, untrusted-content fence, redirect re-validation, ledger) apply on
    // every fetch regardless, so open web is bounded, not ungoverned.
    if (p === "*") return true;
    if (p.startsWith("*.")) {
      const suffix = p.slice(1); // ".docs.example.com"
      return h.length > suffix.length && h.endsWith(suffix);
    }
    return h === p;
  });
}
