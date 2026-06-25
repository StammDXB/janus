// engine/src/kernel/usermodel/model.ts
// Per-realm scored UserModel artifact — files-as-truth
// Kernel purity: no Date.now() / Math.random() / argless new Date()
// Immutability: all operations return fresh objects
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Realm, realmPaths, assertNoCrossRealm } from "../realm.js";
import { containsSecret } from "../memory/gate.js";

// ── Types ───────────────────────────────────────────────────────────────────

export type UserModelSection = "pattern" | "standard" | "in-flight" | "prediction";

const SECTIONS: UserModelSection[] = ["pattern", "standard", "in-flight", "prediction"];

export interface UserModelEntry {
  id: string;
  section: UserModelSection;
  text: string;
  confidence: number;       // 0..1
  provenance: "observed" | "stated";
  createdAt: string;
  lastConfirmedAt: string;
  hits: number;
  misses: number;
}

export interface UserModel {
  realm: Realm;
  updatedAt: string;
  entries: UserModelEntry[];
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function assertExecutionRealm(realm: Realm): void {
  if (realm !== "business" && realm !== "personal") {
    throw new Error(`user-model: realm must be business|personal, got "${realm}"`);
  }
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function sectionPrefix(section: UserModelSection): string {
  // "pattern"→"pat", "standard"→"sta", "in-flight"→"in-", "prediction"→"pre"
  return section.slice(0, 3);
}

function makeEntryId(section: UserModelSection, text: string): string {
  return `${sectionPrefix(section)}-${sha256Hex(text).slice(0, 8)}`;
}

// ── Path ────────────────────────────────────────────────────────────────────

export function userModelPath(dataRoot: string, realm: Realm): string {
  assertExecutionRealm(realm);
  return join(realmPaths(dataRoot, realm).foundation, "USER-MODEL.md");
}

// ── Render (model → markdown) ────────────────────────────────────────────────

function renderUserModel(m: UserModel, updatedAt: string): string {
  const lines: string[] = [
    "---",
    `realm: ${m.realm}`,
    `updatedAt: ${updatedAt}`,
    "kind: user-model",
    "---",
    "",
  ];

  // Render non-empty sections in fixed order
  for (const section of SECTIONS) {
    const sectionEntries = m.entries.filter((e) => e.section === section);
    if (sectionEntries.length === 0) continue;

    lines.push(`## ${section}`);
    for (const e of sectionEntries) {
      const conf = e.confidence.toFixed(2);
      // Lossless bullet: [id | conf=0.NN | hits/misses | provenance | createdAt | lastConfirmedAt] text
      lines.push(
        `- [${e.id} | conf=${conf} | ${e.hits}/${e.misses} | ${e.provenance} | ${e.createdAt} | ${e.lastConfirmedAt}] ${e.text}`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

// ── Parse (markdown → model) ─────────────────────────────────────────────────

function parseUserModel(content: string, realm: Realm): UserModel {
  const lines = content.split("\n");

  // Read frontmatter updatedAt
  let updatedAt = "";
  let inFrontmatter = false;
  let fmDashes = 0;
  let frontmatterDone = false;

  for (const line of lines) {
    if (line.trim() === "---") {
      fmDashes++;
      inFrontmatter = fmDashes === 1;
      if (fmDashes === 2) { frontmatterDone = true; inFrontmatter = false; break; }
      continue;
    }
    if (inFrontmatter) {
      const m = line.match(/^updatedAt:\s*(.+)$/);
      if (m) updatedAt = m[1].trim();
    }
  }

  if (!frontmatterDone) {
    return { realm, updatedAt: "", entries: [] };
  }

  // Walk body: collect section headers and bullets
  let currentSection: UserModelSection | null = null;
  const entries: UserModelEntry[] = [];
  let pastFrontmatter = false;
  let dashes = 0;

  for (const line of lines) {
    if (line.trim() === "---") {
      dashes++;
      if (dashes >= 2) pastFrontmatter = true;
      continue;
    }
    if (!pastFrontmatter) continue;

    // Section header
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      const candidate = headingMatch[1].trim() as UserModelSection;
      currentSection = (SECTIONS as string[]).includes(candidate) ? candidate : null;
      continue;
    }

    // Bullet: - [id | conf=0.NN | hits/misses | provenance | createdAt | lastConfirmedAt] text
    if (currentSection === null) continue;
    const bulletMatch = line.match(/^-\s+\[(.+?)\]\s+(.+)$/);
    if (!bulletMatch) continue;

    const bracket = bulletMatch[1];
    const text = bulletMatch[2].trim();
    const fields = bracket.split(" | ");

    // Tolerate hand edits: skip if wrong field count or unparseable
    if (fields.length !== 6) continue;

    const [id, confField, hitsSlashMisses, provenance, createdAt, lastConfirmedAt] = fields;

    const confMatch = confField.match(/^conf=([0-9.]+)$/);
    if (!confMatch) continue;
    const confidence = parseFloat(confMatch[1]);
    if (isNaN(confidence)) continue;

    const hmMatch = hitsSlashMisses.match(/^(\d+)\/(\d+)$/);
    if (!hmMatch) continue;
    const hits = parseInt(hmMatch[1], 10);
    const misses = parseInt(hmMatch[2], 10);

    if (provenance !== "observed" && provenance !== "stated") continue;

    entries.push({
      id: id.trim(),
      section: currentSection,
      text,
      confidence,
      provenance: provenance as "observed" | "stated",
      createdAt: createdAt.trim(),
      lastConfirmedAt: lastConfirmedAt.trim(),
      hits,
      misses,
    });
  }

  return { realm, updatedAt, entries };
}

// ── Public API ───────────────────────────────────────────────────────────────

export function readUserModel(dataRoot: string, realm: Realm): UserModel {
  assertExecutionRealm(realm);
  const p = userModelPath(dataRoot, realm);
  assertNoCrossRealm(p, realm, dataRoot);
  try {
    const content = readFileSync(p, "utf8");
    return parseUserModel(content, realm);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      return { realm, updatedAt: "", entries: [] };
    }
    throw e;
  }
}

export function writeUserModel(
  dataRoot: string,
  realm: Realm,
  m: UserModel,
  now: string,
): string {
  assertExecutionRealm(realm);
  if (m.realm !== realm) {
    throw new Error(`user-model: model.realm "${m.realm}" does not match target realm "${realm}"`);
  }
  const p = userModelPath(dataRoot, realm);
  assertNoCrossRealm(p, realm, dataRoot);

  // Secret floor: check all entries before writing anything
  for (const entry of m.entries) {
    if (containsSecret(entry.text)) {
      throw new Error("user-model: secret detected in entry text — secrets belong in Keychain, not files");
    }
  }

  const dir = realmPaths(dataRoot, realm).foundation;
  mkdirSync(dir, { recursive: true });
  const content = renderUserModel(m, now);
  writeFileSync(p, content, "utf8");
  return p;
}

export function addEntry(
  dataRoot: string,
  realm: Realm,
  e: Omit<UserModelEntry, "id" | "createdAt" | "lastConfirmedAt" | "hits" | "misses">,
  now: string,
): UserModelEntry {
  assertExecutionRealm(realm);

  // Secret floor before any write
  if (containsSecret(e.text)) {
    throw new Error("user-model: secret detected in entry text — secrets belong in Keychain, not files");
  }

  const id = makeEntryId(e.section, e.text);
  const model = readUserModel(dataRoot, realm);

  // Dedupe: if entry with this id already exists, return it unchanged (no-op)
  const existing = model.entries.find((x) => x.id === id);
  if (existing) return existing;

  const newEntry: UserModelEntry = {
    id,
    section: e.section,
    text: e.text,
    confidence: clamp01(e.confidence),
    provenance: e.provenance,
    createdAt: now,
    lastConfirmedAt: now,
    hits: 0,
    misses: 0,
  };

  const updated: UserModel = {
    realm: model.realm,
    updatedAt: now,
    entries: [...model.entries, newEntry],
  };

  writeUserModel(dataRoot, realm, updated, now);
  return newEntry;
}

export function upsertPredictionEntry(
  dataRoot: string,
  realm: Realm,
  e: { id: string; text: string; confidence: number; provenance: "observed" | "stated" },
  now: string,
): UserModelEntry {
  assertExecutionRealm(realm);

  // Secret floor before any write
  if (containsSecret(e.text)) {
    throw new Error("user-model: secret detected in entry text — secrets belong in Keychain, not files");
  }

  const p = userModelPath(dataRoot, realm);
  assertNoCrossRealm(p, realm, dataRoot);

  const model = readUserModel(dataRoot, realm);
  const idx = model.entries.findIndex((x) => x.id === e.id);

  let upserted: UserModelEntry;
  let newEntries: UserModelEntry[];

  if (idx !== -1) {
    // Refresh text/confidence/provenance; preserve hits/misses/createdAt
    const existing = model.entries[idx];
    upserted = {
      ...existing,
      section: "prediction" as const,
      text: e.text,
      confidence: clamp01(e.confidence),
      provenance: e.provenance,
      lastConfirmedAt: now,
    };
    newEntries = [...model.entries.slice(0, idx), upserted, ...model.entries.slice(idx + 1)];
  } else {
    upserted = {
      id: e.id,
      section: "prediction",
      text: e.text,
      confidence: clamp01(e.confidence),
      provenance: e.provenance,
      createdAt: now,
      lastConfirmedAt: now,
      hits: 0,
      misses: 0,
    };
    newEntries = [...model.entries, upserted];
  }

  writeUserModel(dataRoot, realm, { realm: model.realm, updatedAt: now, entries: newEntries }, now);
  return upserted;
}

// ── editEntry / retireEntry ─────────────────────────────────────────────────

/**
 * Patch an existing entry. Preserves id/section/hits/misses/createdAt.
 * Sets lastConfirmedAt=now. Secret-floors new text (throws before write).
 * Realm-walled (rejects "shared") + assertNoCrossRealm.
 * Throws if id not found.
 */
export function editEntry(
  dataRoot: string,
  realm: Realm,
  id: string,
  patch: { text?: string; confidence?: number },
  now: string,
): UserModelEntry {
  assertExecutionRealm(realm);
  const p = userModelPath(dataRoot, realm);
  assertNoCrossRealm(p, realm, dataRoot);

  // Secret-floor BEFORE read/write
  if (patch.text !== undefined && containsSecret(patch.text)) {
    throw new Error("user-model: secret detected in entry text — secrets belong in Keychain, not files");
  }

  const model = readUserModel(dataRoot, realm);
  const idx = model.entries.findIndex((e) => e.id === id);
  if (idx === -1) {
    throw new Error(`user-model: entry ${id} not found`);
  }

  const existing = model.entries[idx];
  const patched: UserModelEntry = {
    ...existing,
    ...(patch.text !== undefined ? { text: patch.text } : {}),
    ...(patch.confidence !== undefined ? { confidence: clamp01(patch.confidence) } : {}),
    lastConfirmedAt: now,
  };

  const newEntries = [
    ...model.entries.slice(0, idx),
    patched,
    ...model.entries.slice(idx + 1),
  ];

  writeUserModel(dataRoot, realm, { ...model, updatedAt: now, entries: newEntries }, now);
  return patched;
}

/**
 * Remove the entry with this id. Returns true if removed, false if absent.
 * Realm-walled. Writes the model only if something was removed.
 */
export function retireEntry(
  dataRoot: string,
  realm: Realm,
  id: string,
  now: string,
): boolean {
  assertExecutionRealm(realm);
  const p = userModelPath(dataRoot, realm);
  assertNoCrossRealm(p, realm, dataRoot);

  const model = readUserModel(dataRoot, realm);
  const filtered = model.entries.filter((e) => e.id !== id);
  if (filtered.length === model.entries.length) return false;

  writeUserModel(dataRoot, realm, { ...model, updatedAt: now, entries: filtered }, now);
  return true;
}

export function scoreEntry(
  dataRoot: string,
  realm: Realm,
  id: string,
  outcome: "hit" | "miss",
  now: string,
): UserModelEntry {
  assertExecutionRealm(realm);
  const model = readUserModel(dataRoot, realm);
  const idx = model.entries.findIndex((e) => e.id === id);
  if (idx === -1) {
    throw new Error(`user-model: entry ${id} not found`);
  }

  const entry = model.entries[idx];
  let newConfidence: number;
  let newHits = entry.hits;
  let newMisses = entry.misses;

  if (outcome === "hit") {
    newConfidence = clamp01(entry.confidence + (1 - entry.confidence) * 0.34);
    newHits = entry.hits + 1;
  } else {
    newConfidence = clamp01(entry.confidence * 0.66);
    newMisses = entry.misses + 1;
  }

  const updated: UserModelEntry = {
    ...entry,
    confidence: newConfidence,
    hits: newHits,
    misses: newMisses,
    lastConfirmedAt: now,
  };

  const newEntries = [
    ...model.entries.slice(0, idx),
    updated,
    ...model.entries.slice(idx + 1),
  ];

  const updatedModel: UserModel = {
    realm: model.realm,
    updatedAt: now,
    entries: newEntries,
  };

  writeUserModel(dataRoot, realm, updatedModel, now);
  return updated;
}
