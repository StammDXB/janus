// engine/src/kernel/selfrepair/proposal.ts
//
// EngineProposal — HMAC-stamped vault store (§1.5 of the self-repair plan,
// Task 8). Forged tray cards cannot exist: writeEngineProposal stamps every
// record with an HMAC over a Keychain-only key; readEngineProposal
// recomputes and refuses (throws) on any mismatch or missing key. This
// mirrors control/ledger.ts's anchor convention (HMAC-SHA256 keyed by a
// Keychain secret, never trusted from the file alone) but is its own store,
// scoped to its own key entry — the skill proposals store (control/proposal.ts)
// is untouched by this wave, and `readProposal` there stays a bare JSON.parse
// (Delta 0.5): engine proposals never share that path.
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Proposal } from "../control/proposal.js";
import { engineProposalsDir } from "../control/paths.js";
import type { KeychainPort } from "../control/keychain.js";
import type { VerifyEvidence } from "./verify.js";

export interface EngineProposal extends Proposal {
  kind: "engine-change";
  tier: "gated";
  diffSha256: string;
  baseHead: string;
  evidence: VerifyEvidence;
  auditorVerdict: "PASS";
  hmac?: string;
}

export class EngineProposalTamperedError extends Error {
  constructor(id: string) {
    super(`engine proposal tampered or unverifiable: ${id}`);
    this.name = "EngineProposalTamperedError";
  }
}

// Mirrors control/proposal.ts's PROPOSAL_ID_RE exactly (Task 8 spec: "id
// validation reuses PROPOSAL_ID_RE semantics — path traversal pinned").
const PROPOSAL_ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

const HMAC_SERVICE = "janus-control";
const HMAC_ACCOUNT = "engine-proposal-v1";

function engineProposalPath(id: string): string {
  if (!PROPOSAL_ID_RE.test(id)) throw new Error(`invalid engine proposal id: ${id}`);
  return join(engineProposalsDir(), `${id}.json`);
}

function getOrCreateKey(kc: KeychainPort): Buffer {
  const hex = kc.getSecret(HMAC_SERVICE, HMAC_ACCOUNT);
  if (hex) return Buffer.from(hex, "hex");
  const key = randomBytes(32);
  kc.setSecret(HMAC_SERVICE, HMAC_ACCOUNT, key.toString("hex"));
  return key;
}

function getKeyIfPresent(kc: KeychainPort): Buffer | null {
  const hex = kc.getSecret(HMAC_SERVICE, HMAC_ACCOUNT);
  return hex ? Buffer.from(hex, "hex") : null;
}

// Canonical, order-stable serialization of everything except `hmac` itself,
// so an absent field and a JSON-omitted field hash identically.
function canonicalize(p: Omit<EngineProposal, "hmac">): string {
  return JSON.stringify(p);
}

function hmacFor(canonical: string, key: Buffer): string {
  return createHmac("sha256", key).update(canonical).digest("hex");
}

export function writeEngineProposal(p: EngineProposal, kc: KeychainPort): string {
  const path = engineProposalPath(p.id);
  const { hmac: _drop, ...rest } = p;
  const key = getOrCreateKey(kc);
  const stamped: EngineProposal = { ...rest, hmac: hmacFor(canonicalize(rest), key) };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(stamped, null, 2) + "\n");
  return path;
}

// Fail-closed: a missing key or an hmac mismatch both throw — never returns
// unverified data to a caller (the panel card, the CLI, or apply's re-derivation).
export function readEngineProposal(id: string, kc: KeychainPort): EngineProposal {
  const path = engineProposalPath(id);
  const raw = JSON.parse(readFileSync(path, "utf8")) as EngineProposal;
  const key = getKeyIfPresent(kc);
  if (!key) throw new EngineProposalTamperedError(id);
  const { hmac, ...rest } = raw;
  if (!hmac || hmacFor(canonicalize(rest), key) !== hmac) {
    throw new EngineProposalTamperedError(id);
  }
  return raw;
}

export function listOpenEngineProposals(kc: KeychainPort): EngineProposal[] {
  const dir = engineProposalsDir();
  if (!existsSync(dir)) return [];
  const ids = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5));
  const open: EngineProposal[] = [];
  for (const id of ids) {
    const p = readEngineProposal(id, kc);
    if (p.disposition !== "applied" && p.disposition !== "rejected") open.push(p);
  }
  return open;
}
