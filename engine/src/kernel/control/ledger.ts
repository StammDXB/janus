import { createHash, createHmac, randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ledgerPath as controlLedgerPath } from "./paths.js";
// Type-only: the concrete MacKeychain adapter must NEVER be imported here at
// runtime. A static value import would eagerly load keychain.ts's top-level
// `import { execFileSync } from "node:child_process"` the moment ANY module
// that touches the ledger (including engine/test/setup.ts, loaded for every
// test file) is imported — before a test file's own `vi.mock("node:child_process")`
// has a chance to take effect, silently defeating that mock and letting a
// keychain-argv test hit the REAL macOS Keychain. The concrete adapter is
// wired from the outside (cli/janus.ts, mirroring how credentials.ts callers
// already do `new MacKeychain()` at the CLI layer) via setLedgerKeychain().
import type { KeychainPort } from "./keychain.js";

export interface LedgerEvent {
  type: string;
  detail: string;
  autonomyLevel?: string;
  verdict?: string;
  payload?: Record<string, unknown>;
}

export interface LedgerEntry extends LedgerEvent {
  seq: number;
  ts: string;
  prevHash: string;
  hash: string;
  // HMAC-SHA256(key, hash), hex. Anchors the entry to a Keychain-only key so
  // a full file rewrite (valid recomputed hash chain, but no key) cannot
  // re-chain the ledger undetected. Optional so pre-migration entries can be
  // retro-anchored in place (Task 11) without breaking hashEntry's tuple.
  hmac?: string;
}

const GENESIS = "0".repeat(64);

// --- HMAC anchor -----------------------------------------------------------
// Keychain is a quarantined platform seam (see keychain.ts): the ledger never
// talks to `security` directly, only through KeychainPort.
const HMAC_SERVICE = "janus-control";
const HMAC_ACCOUNT = "ledger-hmac-v1";

let keychainProvider: KeychainPort | null = null;
let cachedKey: Buffer | null = null;

/** Inject (or clear, with null) the Keychain used for the ledger HMAC key.
 *  Returns the previous provider so callers can restore it. Also clears the
 *  in-process key cache, so a swapped keychain is re-read on next use. */
export function setLedgerKeychain(kc: KeychainPort | null): KeychainPort | null {
  const prev = keychainProvider;
  keychainProvider = kc;
  cachedKey = null;
  return prev;
}

function resolveKeychain(): KeychainPort {
  if (keychainProvider) return keychainProvider;
  // No implicit default: the ledger never constructs a concrete Keychain
  // adapter itself (see the import note above). Production wiring calls
  // setLedgerKeychain(new MacKeychain()) once at CLI startup; tests inject
  // an InMemoryKeychain (engine/test/setup.ts, eval/cases.ts withFixture).
  throw new Error("ledger: no keychain injected — call setLedgerKeychain() before any ledger operation");
}

/** Read the HMAC key if present. Never creates it — used by verifyLedger,
 *  which must fail closed rather than materialize a missing key. */
function readKeyIfPresent(): Buffer | null {
  if (cachedKey) return cachedKey;
  const hex = resolveKeychain().getSecret(HMAC_SERVICE, HMAC_ACCOUNT);
  if (!hex) return null;
  cachedKey = Buffer.from(hex, "hex");
  return cachedKey;
}

/** Read the HMAC key, lazily creating and persisting one on first use. */
function getOrCreateKey(): Buffer {
  const existing = readKeyIfPresent();
  if (existing) return existing;
  const key = randomBytes(32);
  resolveKeychain().setSecret(HMAC_SERVICE, HMAC_ACCOUNT, key.toString("hex"));
  cachedKey = key;
  return key;
}

function hmacFor(hash: string, key: Buffer): string {
  return createHmac("sha256", key).update(hash).digest("hex");
}

// Delegates to control/paths.ts — the single source of the control-plane
// location. No dataRoot parameter: an ignored one would be a landmine
// (a test passing a tmp dataRoot would silently hit the real ~/.janus).
export function ledgerPath(): string {
  return controlLedgerPath();
}

// Canonical, order-stable serialization of everything except `hash`.
// Optional fields collapse to null so an absent field and a JSON-omitted field
// hash identically (round-trip safe).
function hashEntry(e: Omit<LedgerEntry, "hash">): string {
  const canonical = JSON.stringify([
    e.seq, e.ts, e.type, e.detail,
    e.autonomyLevel ?? null, e.verdict ?? null, e.payload ?? null, e.prevHash,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

export function readLedger(): LedgerEntry[] {
  const path = ledgerPath();
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LedgerEntry);
}

function lastEntry(): LedgerEntry | null {
  const path = ledgerPath();
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim());
  return lines.length ? (JSON.parse(lines[lines.length - 1]) as LedgerEntry) : null;
}

export function appendLedger(event: LedgerEvent, now: string): LedgerEntry {
  const last = lastEntry();
  const prevHash = last ? last.hash : GENESIS;
  const base: Omit<LedgerEntry, "hash"> = {
    seq: (last ? last.seq : 0) + 1,
    ts: now, type: event.type, detail: event.detail,
    autonomyLevel: event.autonomyLevel, verdict: event.verdict, payload: event.payload, prevHash,
  };
  const hash = hashEntry(base);
  const entry: LedgerEntry = { ...base, hash, hmac: hmacFor(hash, getOrCreateKey()) };
  const path = ledgerPath();
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(entry) + "\n");
  return entry;
}

// Pure chain-integrity check (hash + prevHash linkage only, no HMAC).
// Reusable against an arbitrary entry list — in particular the legacy,
// pre-HMAC ledger file `janus migrate-control` (Task 11) reads off disk
// before it has any HMAC key to check against.
export function verifyChain(entries: LedgerEntry[]): { ok: boolean; brokenAt?: number } {
  let prevHash = GENESIS;
  for (const e of entries) {
    if (e.prevHash !== prevHash) return { ok: false, brokenAt: e.seq };
    const { hash, hmac, ...rest } = e;
    if (hashEntry(rest) !== hash) return { ok: false, brokenAt: e.seq };
    prevHash = e.hash;
  }
  return { ok: true };
}

export function verifyLedger(): { ok: boolean; brokenAt?: number; reason?: string } {
  const key = readKeyIfPresent();
  if (!key) return { ok: false, reason: "hmac-key-missing" };
  const entries = readLedger();
  const chain = verifyChain(entries);
  if (!chain.ok) return chain;
  for (const e of entries) {
    if (!e.hmac || hmacFor(e.hash, key) !== e.hmac) return { ok: false, brokenAt: e.seq, reason: "hmac-invalid" };
  }
  return { ok: true };
}

// Retro-anchor: ensure every entry currently at ledgerPath() carries a valid
// hmac, computed against the (lazily created) Keychain key. Used once by
// `janus migrate-control` (Task 11) to anchor entries copied in from the
// legacy, pre-HMAC ledger. Idempotent — entries that already have a valid
// hmac are left as-is; `hash`/`prevHash` are NEVER touched, so chain links
// (and hashEntry's tuple) survive unchanged. Atomic write (tmp + rename) so a
// crash mid-write cannot leave a truncated ledger.
export function retroAnchorLedger(): void {
  const path = ledgerPath();
  if (!existsSync(path)) return;
  const key = getOrCreateKey();
  const anchored = readLedger().map((e) => (e.hmac ? e : { ...e, hmac: hmacFor(e.hash, key) }));
  const body = anchored.map((e) => JSON.stringify(e)).join("\n") + (anchored.length ? "\n" : "");
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, body);
  renameSync(tmp, path);
}
