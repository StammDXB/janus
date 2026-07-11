import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { generatePanelToken } from "./server-core.js";
import { tokenSecretPath, tokenUrlPath } from "../control/paths.js";

// Path of the persisted panel seed. The seed (not the token) is stored so the
// derived token is stable across restarts — the supervised panel keeps one URL.
// S3: lives under the control home (paths.tokenSecretPath), not any dataRoot —
// the agent-writable data side must never hold the panel's own auth secret.
export function panelSecretPath(): string {
  return tokenSecretPath();
}

// Path where the resolved panel URL is written for discoverability (so the
// operator / launchd log / a future `janus panel url` can find the live URL).
export function panelUrlPath(): string {
  return tokenUrlPath();
}

// Resolve a STABLE loopback-panel token for this install. Reads the persisted
// 0600 seed if present; otherwise mints a fresh 32-byte seed and persists it.
// The token is sha256(seed) (via generatePanelToken), so it never changes
// across restarts — the launchd-supervised panel always serves the same URL.
export function resolvePanelToken(): string {
  const p = panelSecretPath();
  let seed = "";
  if (existsSync(p)) {
    seed = readFileSync(p, "utf8").trim();
  }
  if (!seed) {
    seed = randomBytes(32).toString("hex");
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    writeFileSync(p, seed + "\n", { mode: 0o600 });
  }
  // Always re-assert owner-only perms — a seed copied in by other means may be lax.
  try { chmodSync(p, 0o600); } catch { /* best-effort hardening */ }
  return generatePanelToken(seed);
}

// Resolve the panel's live loopback URL (with the token). Prefers the URL the
// running daemon wrote to control/panel.url (its actual host:port); falls back
// to constructing one from the stable token + the given port. Used by
// `janus chat --panel` to open the cockpit in the browser.
export function resolvePanelUrl(port: number): string {
  const up = panelUrlPath();
  if (existsSync(up)) {
    const u = readFileSync(up, "utf8").trim();
    if (u) return u;
  }
  return `http://127.0.0.1:${port}/?token=${resolvePanelToken()}`;
}
