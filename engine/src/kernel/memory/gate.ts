import type { MemoryType, Provenance } from "./record.js";
import type { Scorer } from "./scorer.js";
import type { Realm } from "../realm.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface GateInput {
  body: string;
  mtype: MemoryType;
  provenance: Provenance;
  realm: Realm;
}

export interface GateResult {
  admit: boolean;
  importance: number;
  reason: string;
}

// ── Secret detection ───────────────────────────────────────────────────────

// Patterns for common secret formats
const SECRET_PATTERNS: RegExp[] = [
  // sk- style tokens (e.g. OpenAI, Anthropic API keys) — at least 8 chars after sk-
  /\bsk-[A-Za-z0-9_\-]{8,}/,
  // AWS access key IDs
  /\bAKIA[A-Z0-9]{16}\b/,
  // PEM headers (private/public keys, certificates)
  /-----BEGIN\s+[\w ]+KEY-----/,
  /-----BEGIN\s+CERTIFICATE-----/,
  // api_key, password, token, secret followed by assignment-like value (key=val or key: val)
  /\b(?:api_key|password|token|secret)\s*[:=]\s*\S{4,}/i,
  // Long hex strings (≥32 hex chars) co-occurring with secret keyword in text
  // Only flag when context contains a secret keyword — avoids etags, git SHAs, etc.
  /\b(?:key|token|secret|password|credential|bearer)\b[\s\S]{0,60}\b[0-9a-fA-F]{32,}\b/i,
  /\b[0-9a-fA-F]{32,}\b[\s\S]{0,60}\b(?:key|token|secret|password|credential|bearer)\b/i,
  // Base64 with explicit padding or +// characters (signals encoded binary, not prose)
  /[A-Za-z0-9+/]{32,}={1,2}(?![A-Za-z0-9])/,
  /[A-Za-z0-9]{20,}[+/][A-Za-z0-9+/]{11,}/,
];

export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

// ── Gate logic ─────────────────────────────────────────────────────────────

const DEFAULT_THRESHOLD = 4;

export async function gateMemoryWrite(
  input: GateInput,
  scorer: Scorer,
  opts?: { threshold?: number },
): Promise<GateResult> {
  if (containsSecret(input.body)) {
    return { admit: false, importance: 0, reason: "secret detected — write refused" };
  }

  const threshold = opts?.threshold ?? DEFAULT_THRESHOLD;
  const importance = await scorer.score({
    body: input.body,
    mtype: input.mtype,
    provenance: input.provenance,
    realm: input.realm,
  });

  if (input.provenance === "user") {
    return { admit: true, importance, reason: "user-asserted fact admitted" };
  }

  if (importance >= threshold) {
    return { admit: true, importance, reason: `agent fact admitted (importance ${importance} >= ${threshold})` };
  }

  return { admit: false, importance, reason: `agent fact rejected (importance ${importance} < ${threshold})` };
}
