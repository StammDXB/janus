import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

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
}

const GENESIS = "0".repeat(64);

export function ledgerPath(dataRoot: string): string {
  return join(dataRoot, "control", "ledger.ndjson");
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

export function readLedger(dataRoot: string): LedgerEntry[] {
  const path = ledgerPath(dataRoot);
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LedgerEntry);
}

function lastEntry(dataRoot: string): LedgerEntry | null {
  const path = ledgerPath(dataRoot);
  if (!existsSync(path)) return null;
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim());
  return lines.length ? (JSON.parse(lines[lines.length - 1]) as LedgerEntry) : null;
}

export function appendLedger(dataRoot: string, event: LedgerEvent, now: string): LedgerEntry {
  const last = lastEntry(dataRoot);
  const prevHash = last ? last.hash : GENESIS;
  const base: Omit<LedgerEntry, "hash"> = {
    seq: (last ? last.seq : 0) + 1,
    ts: now, type: event.type, detail: event.detail,
    autonomyLevel: event.autonomyLevel, verdict: event.verdict, payload: event.payload, prevHash,
  };
  const entry: LedgerEntry = { ...base, hash: hashEntry(base) };
  const path = ledgerPath(dataRoot);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, JSON.stringify(entry) + "\n");
  return entry;
}

export function verifyLedger(dataRoot: string): { ok: boolean; brokenAt?: number } {
  let prevHash = GENESIS;
  for (const e of readLedger(dataRoot)) {
    if (e.prevHash !== prevHash) return { ok: false, brokenAt: e.seq };
    const { hash, ...rest } = e;
    if (hashEntry(rest) !== hash) return { ok: false, brokenAt: e.seq };
    prevHash = e.hash;
  }
  return { ok: true };
}
