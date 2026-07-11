# Janus Step 1 — TDD Implementation Plan: "Janus can answer from Lucas's real files"

Repo: `/Users/lucasstamm/janus`, branch `feat/janus-alive`. Suite is GREEN (136 files / 695 tests). Every task: RED test → GREEN impl → commit. Run tests with `npm test` from `/Users/lucasstamm/janus` (or `npx vitest run <file>` inside `engine/` for a single file). Build gate: `npm run build` exits 0.

## Global invariants (read before any task)

**Security chokepoints (all of them, named):**
1. **Traversal** — ONE chokepoint: `resolveVaultPath()` in `engine/src/kernel/corpus/vaults.ts` (T3). Every corpus file access (walker enumeration excepted — it never takes user input) goes through it. Rejects: absolute `relPath`, any `..` segment, empty path, NUL bytes, backslashes. Mirrors the `OUTBOX_ID_RE`/`NAME_RE` fail-closed pattern in `control/outbox.ts:23` and `control/credentials.ts:25`.
2. **Symlink escape** — two layers: the walker (T4) `lstat`s and skips ALL symlinks; `resolveVaultPath` additionally `realpathSync`s both the vault root and the candidate and asserts `real.startsWith(realRoot + sep)`, so a symlinked `.md` that somehow got indexed still cannot read outside the vault.
3. **Size bombs** — walker skips files > `MAX_FILE_BYTES` (512 KB; largest real file is 144 KB); `readCorpusFile` (T7) refuses files > 2 MB, caps `limit` at 500 lines and output at 40,000 chars.
4. **Binary files** — `.md` extension allowlist in both walker and reader, plus a NUL-byte sniff of the first 8 KB in the reader (refuse if found).
5. **Secrets** — `containsSecret` (memory/gate.ts) is the floor: applied per-chunk at ingest (chunk skipped + counted in `secretsSkipped`) and to every `readCorpusFile` output slice (refuse with error). Nothing secret-shaped ever enters `corpus.db` or a model prompt.

**Read-only invariant — ENFORCED, not intended:**
- No function in `engine/src/kernel/corpus/` imports any write-capable fs API. Enforced by a **static tripwire test** (T7) that reads every `engine/src/kernel/corpus/*.ts` source file and fails if it matches `/writeFileSync|appendFile|createWriteStream|rmSync|unlinkSync|renameSync|mkdirSync|cpSync|truncate/` (the one exception: `index-db.ts` may write ONLY under `data/.index/` — it is excluded from the tripwire by filename and covered by its own test asserting it never touches the vault).
- Runtime layer: `readCorpusFile` opens with `openSync(p, "r")` (O_RDONLY).
- Behavioral layer: T11 integration test ingests a tmp vault, runs search + read, then asserts every file's `mtimeMs` and content hash are byte-identical.

**Corpus index stays derived, never canonical:** `data/.index/corpus.db` (gitignored via existing `data/*` rule) is built exclusively by drop-and-rebuild `reindexCorpus()` — same pattern as `reindexMemory` (memory/index-db.ts:63) and `reindexSkills`. There is no code path that writes corpus content anywhere except this DB, and no code path that reads corpus content FROM the DB for anything other than search hits/snippets — `corpus.read` always goes back to the real file. Deleting `corpus.db` + `janus ingest` restores everything.

**Realm story:** `VaultConfig.realm` is a plain metadata field; `corpus.db` stores realm as an UNINDEXED column; `searchCorpus(dataRoot, realm, ...)` filters `WHERE realm = ? OR realm = 'shared'`. The traversal chokepoint is realm-free. Lucas's corpus mounts into `business`. Step 2 collapses the wall by (a) dropping the WHERE filter (one line in `SEARCH_SQL`) and (b) ignoring the field — no schema migration, no rewrite, because realm never participates in path resolution or chunking.

**Model calls:** zero. Every function in this step is deterministic. If an implementer thinks a task needs `LLMPort`, the plan is being misread — stop.

---

## T1 — Fix the inverted relevance signal in compositeScore

**Goal:** best BM25 match must rank first; today it ranks last.

**Test first:** `engine/test/memory-retrieve-ranking.test.ts` (new file).

```ts
// engine/test/memory-retrieve-ranking.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { retrieveMemory, compositeScore } from "../src/kernel/memory/retrieve.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
const NOW = "2026-07-11T10:00:00Z";

describe("compositeScore relevance direction", () => {
  it("scores a stronger BM25 match higher when importance and recency are equal", () => {
    const base = { id: "x", realm: "business", tier: "archival", mtype: "semantic",
      importance: 5, created: NOW, body: "", path: "", tags: [] } as any;
    const strong = compositeScore({ ...base, bm25: -5.0 }, NOW);
    const weak   = compositeScore({ ...base, bm25: -0.5 }, NOW);
    expect(strong).toBeGreaterThan(weak);   // FAILS today
  });

  it("is monotone increasing in match quality (-bm25) and bounded in [0,1] contribution", () => {
    const base = { id: "x", realm: "business", tier: "archival", mtype: "semantic",
      importance: 0, created: "2000-01-01T00:00:00Z", body: "", path: "", tags: [] } as any;
    const bm25s = [0, -0.1, -0.5, -1, -2, -5, -20, -100];
    const scores = bm25s.map((b) => compositeScore({ ...base, bm25: b }, NOW));
    for (let i = 1; i < scores.length; i++) expect(scores[i]).toBeGreaterThan(scores[i - 1]); // FAILS today (decreasing)
    expect(scores[0]).toBeCloseTo(0, 5);   // non-match (bm25=0) contributes zero relevance — FAILS today (0.5*1.0)
    for (const s of scores) { expect(s).toBeGreaterThanOrEqual(0); expect(s).toBeLessThanOrEqual(1); }
  });
});

describe("retrieveMemory ordering end-to-end", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-rank-")); initData(dataRoot); });

  it("returns the multi-term match ahead of the single-term match", async () => {
    const opts = { dataRoot, realm: "business" as const, mtype: "semantic" as const,
      provenance: "user" as const, now: NOW, scorer: new StubScorer(5) };
    await rememberMemory({ ...opts, body: "phuket relocation budget spreadsheet phuket villa rental phuket schools" });
    await rememberMemory({ ...opts, body: "quarterly budget review for the consulting practice" });
    const r = retrieveMemory(dataRoot, "business", "phuket relocation villa", NOW);
    expect(r.relevant.length).toBeGreaterThanOrEqual(2);
    expect(r.relevant[0].body).toContain("phuket");   // FAILS today: inverted relevance + equal imp/recency tips to the weak match
  });
});
```

Run it, SEE it fail, paste the failure. **Why it fails today:** `retrieve.ts:22` computes `1/(1+|bm25|)` which strictly decreases as the (negative, better-when-more-negative) FTS5 bm25 improves, and evaluates to 1.0 (max) at bm25=0.

**Files to edit:** `engine/src/kernel/memory/retrieve.ts` only.

**Exact fix (replace lines 13–27):**

```ts
// ── compositeScore ─────────────────────────────────────────────────────────
//
// Blends three signals into a single ranking score (higher = more useful):
//   relevance = s / (1 + s) where s = max(0, -bm25)
//     SQLite FTS5 bm25() is NEGATIVE and more-negative-is-better, so s >= 0
//     grows with match quality. s/(1+s) is monotone increasing in s
//     (d/ds = 1/(1+s)^2 > 0), bounded in [0,1), and exactly 0 for a
//     non-match (bm25 >= 0). Deliberately NOT rank-relative min-max over the
//     candidate set: that would score the best of an all-garbage set at 1.0.
//   imp       = importance / 10          — normalised 0-1
//   recency   = exp(-ageDays / 30)       — half-life ≈ 30 days
//   score     = 0.5*relevance + 0.3*imp + 0.2*recency

export function compositeScore(hit: SearchHit, now: string): number {
  const s = Math.max(0, -hit.bm25);
  const relevance = s / (1 + s);
  const imp = hit.importance / 10;
  const ageDays = Math.max(0, (Date.parse(now) - Date.parse(hit.created)) / 86_400_000);
  const recency = Math.exp(-ageDays / 30);
  return 0.5 * relevance + 0.3 * imp + 0.2 * recency;
}
```

Note: the second monotonicity assertion uses importance 0 and an ancient `created` so recency ≈ 0 and only relevance varies; keep it that way.

**Commit:** `fix(memory): un-invert BM25 relevance in compositeScore (monotone s/(1+s) of -bm25)`

**Done:** `npm test` → 137 files, 695+4 tests passing, 0 failed. `npm run build` exits 0.

---

## T2 — Index the dead `tags` field

**Goal:** a memory tagged `["phuket"]` is findable by query "phuket" even when the body doesn't contain the word.

**Test first:** add to `engine/test/memory-index.test.ts` (existing file — read it first, follow its setup conventions):

```ts
it("finds a record by tag when the tag word is absent from the body", async () => {
  await rememberMemory({ dataRoot, realm: "business", body: "Villa shortlist for the relocation project",
    mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(6), tags: ["phuket", "thailand"] });
  // (if rememberMemory does not accept tags, write the MemoryRecord via writeMemoryFile directly with tags set, then reindexMemory)
  reindexMemory(dataRoot);
  const hits = searchIndex(dataRoot, "business", "phuket", 5);
  expect(hits.length).toBeGreaterThan(0);                    // FAILS today: no tags column in FTS table
  expect(hits[0].tags).toContain("phuket");                  // FAILS today: SearchHit has no tags
});
```

Check `remember.ts` for whether it accepts tags; if not, construct the record with `writeMemoryFile` (record.ts:107) — do NOT widen `rememberMemory`'s signature in this task. **Why it fails today:** `CREATE_TABLE_SQL` (index-db.ts:26-37) has no tags column; tags are parsed and validated (record.ts:79-84) then discarded.

**Files to edit:** `engine/src/kernel/memory/index-db.ts`.

**Exact changes:**
- `CREATE_TABLE_SQL`: add indexed column `tags` after `body` (FTS5 unicode61 tokenizer splits `["phuket","thailand"]` on punctuation, so JSON text is searchable as words).
- `INSERT_SQL`: add `tags` column + placeholder; insert `JSON.stringify(rec.tags)`.
- `SearchHit`: add `tags: string[]`; map with `JSON.parse(row["tags"] as string)` (exact round-trip because we stored JSON).
- No migration: the index is derived; `reindexMemory` already drop-and-rebuilds (rmSync at line 69-71). The live `data/.index/memory.db` becomes stale-schema until the next reindex — T11 runs `janus reindex` on the real data root.

**Interface after this task (consumed by nothing downstream, but canonical):**

```ts
export interface SearchHit {
  id: string; realm: Realm; tier: MemoryTier; mtype: MemoryType;
  importance: number; created: string; body: string; path: string;
  tags: string[]; bm25: number;
}
```

**Commit:** `feat(memory): index tags in FTS5 so tagged memories are searchable`

**Done:** `npm test` green (fix any existing memory-index tests that assert exact column lists); `npm run build` exits 0.

---

## T3 — Vault config: `data/control/vaults.json` + the traversal chokepoint

**Goal:** a fail-closed, realm-scoped, allow-list mount registry and THE single path-resolution gate.

**Test first:** `engine/test/corpus-vaults.test.ts` (new):

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { readVaults, writeVaults, resolveVaultPath, vaultsConfigPath, type VaultConfig } from "../src/kernel/corpus/vaults.js";

describe("vault config", () => {
  let dataRoot: string; let vaultDir: string;
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-vault-"));
    initData(dataRoot);
    vaultDir = mkdtempSync(join(tmpdir(), "corpus-"));
    writeFileSync(join(vaultDir, "note.md"), "# Hello\nbody", "utf8");
  });

  it("fails closed: no config file means zero vaults", () => {
    expect(readVaults(dataRoot)).toEqual([]);            // FAILS today: module does not exist
  });
  it("round-trips a vault through write/read and validates the mount path exists", () => {
    const v: VaultConfig = { name: "lucas-core", path: vaultDir, realm: "business", readonly: true };
    writeVaults(dataRoot, [v]);
    expect(readVaults(dataRoot)).toEqual([v]);
  });
  it("rejects a config entry whose readonly is not literally true", () => {
    writeFileSync(vaultsConfigPath(dataRoot),
      JSON.stringify({ vaults: [{ name: "x", path: vaultDir, realm: "business", readonly: false }] }), "utf8");
    expect(() => readVaults(dataRoot)).toThrow(/readonly/);
  });
  it("rejects invalid vault names and nonexistent mount paths", () => {
    expect(() => writeVaults(dataRoot, [{ name: "Bad Name!", path: vaultDir, realm: "business", readonly: true }])).toThrow(/name/);
    expect(() => writeVaults(dataRoot, [{ name: "ok", path: join(vaultDir, "nope"), realm: "business", readonly: true }])).toThrow(/path/);
  });

  describe("resolveVaultPath — the traversal chokepoint", () => {
    let vaults: VaultConfig[];
    beforeEach(() => { vaults = [{ name: "v", path: vaultDir, realm: "business", readonly: true }]; });

    it("resolves a plain relative path inside the vault", () => {
      expect(resolveVaultPath(vaults, "v", "note.md")).toBe(join(vaultDir, "note.md"));
    });
    it("rejects .. traversal, absolute paths, NUL bytes, backslashes, empty, unknown vault", () => {
      expect(() => resolveVaultPath(vaults, "v", "../etc/passwd")).toThrow(/traversal|invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "a/../../b.md")).toThrow(/traversal|invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "/etc/passwd")).toThrow(/absolute|invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "a .md")).toThrow(/invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "a\\b.md")).toThrow(/invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "")).toThrow(/invalid/i);
      expect(() => resolveVaultPath(vaults, "nope", "note.md")).toThrow(/unknown vault/i);
    });
    it("rejects a symlink that escapes the vault root", () => {
      const outside = mkdtempSync(join(tmpdir(), "outside-"));
      writeFileSync(join(outside, "secret.md"), "secret", "utf8");
      symlinkSync(join(outside, "secret.md"), join(vaultDir, "link.md"));
      expect(() => resolveVaultPath(vaults, "v", "link.md")).toThrow(/outside|escape/i);
    });
  });
});
```

**Why it fails today:** `engine/src/kernel/corpus/` does not exist.

**Files to create:** `engine/src/kernel/corpus/vaults.ts`. **Edit:** `engine/src/cli/init.ts` (seed an empty `{"vaults":[]}` at `data/control/vaults.json`, idempotent like `seedControlConfig`; update `engine/test/init.test.ts` expectations if it asserts created-file lists).

**Exact interfaces (canonical — every later task consumes these):**

```ts
// engine/src/kernel/corpus/vaults.ts
import type { Realm } from "../realm.js";

export interface VaultConfig {
  name: string;        // /^[a-z0-9][a-z0-9-]{1,48}$/ — same shape as credentials NAME_RE
  path: string;        // absolute, must exist and be a directory at write AND read time
  realm: Realm;        // realm this vault is mounted into ("business" for lucas-core, Step 1)
  readonly: true;      // literal true; any other value fails parse (fail closed)
  exclude?: string[];  // extra dir basenames to skip, merged with DEFAULT_EXCLUDES
}

export function vaultsConfigPath(dataRoot: string): string;      // join(dataRoot,"control","vaults.json")
export function readVaults(dataRoot: string): VaultConfig[];     // missing file → []; malformed/invalid → throw (loud, still closed)
export function writeVaults(dataRoot: string, vaults: VaultConfig[]): void; // validates every entry before writing
export function vaultsForRealm(vaults: VaultConfig[], realm: Realm): VaultConfig[]; // vault.realm === realm || vault.realm === "shared"
export function resolveVaultPath(vaults: VaultConfig[], vaultName: string, relPath: string): string;
```

`resolveVaultPath` implementation contract (keep <50 lines): (1) find vault by name else throw `unknown vault`; (2) reject relPath if empty, contains `\0`, contains `\\`, `isAbsolute()`, or any `.`/`..` segment after `split("/")`; (3) `realRoot = realpathSync(vault.path)`; `candidate = join(realRoot, relPath)`; if candidate exists, `real = realpathSync(candidate)` else throw ENOENT-style error; (4) assert `real === realRoot || real.startsWith(realRoot + sep)` else throw `escapes vault (outside mount)`. Fail closed at every branch.

Note `writeVaults` writes ONLY the config JSON under `data/control/` — it never touches a vault; it is exempt from the read-only tripwire by explicit filename allowance (see T7).

**Commit:** `feat(corpus): vault mount config with fail-closed traversal chokepoint`

**Done:** `npx vitest run test/corpus-vaults.test.ts` all green; full `npm test` green; `npm run build` exits 0.

---

## T4 — Deterministic vault walker

**Goal:** enumerate every indexable `.md` file in a vault, deterministically, skipping junk, symlinks, and size bombs.

**Test first:** `engine/test/corpus-walk.test.ts` (new):

```ts
import { walkVault, DEFAULT_EXCLUDES, MAX_FILE_BYTES } from "../src/kernel/corpus/walk.js";
// fixture built in beforeEach inside a mkdtemp vault:
//   a.md, sub/b.md, node_modules/x.md, .git/y.md, .worktrees/z.md, .obsidian/o.md,
//   image.png, big.md (MAX_FILE_BYTES+1 bytes of "a"), link.md -> /tmp-outside/c.md (symlink)

it("returns only real .md files, relative paths, sorted, excluding junk dirs, symlinks, oversize", () => {
  const files = walkVault(vaultDir);                       // FAILS today: module does not exist
  expect(files.map(f => f.relPath)).toEqual(["a.md", "sub/b.md"]);  // sorted, deterministic
  for (const f of files) { expect(f.size).toBeGreaterThan(0); expect(f.absPath.startsWith(vaultDir)).toBe(true); }
});
it("honors extra excludes", () => {
  expect(walkVault(vaultDir, ["sub"]).map(f => f.relPath)).toEqual(["a.md"]);
});
```

**Why it fails today:** module does not exist.

**Files to create:** `engine/src/kernel/corpus/walk.ts`.

**Exact interfaces:**

```ts
// engine/src/kernel/corpus/walk.ts
export interface WalkedFile { relPath: string; absPath: string; size: number; mtimeMs: number; }
export const DEFAULT_EXCLUDES: readonly string[]; // ["node_modules", ".git", ".worktrees", ".obsidian", "dist", "coverage"]
export const MAX_FILE_BYTES: number;              // 512 * 1024
export function walkVault(vaultRoot: string, extraExcludes?: string[]): WalkedFile[];
```

Contract: recursive `readdirSync(dir, { withFileTypes: true })`; skip any dirent whose name starts with `.` or is in the merged exclude set; skip symlinks via `dirent.isSymbolicLink()` (files AND directories); only files ending `.md`; `lstatSync` for size/mtime; skip `size > MAX_FILE_BYTES`; relPaths use `/` separators; final list sorted lexicographically by relPath (determinism). Build new arrays, no mutation of inputs. Justification for excludes: the real corpus has 45 md files in `node_modules` and a full duplicate snapshot under `.worktrees` — both are noise.

**Commit:** `feat(corpus): deterministic vault walker (md-only, symlink/size/junk guarded)`

**Done:** `npx vitest run test/corpus-walk.test.ts` green; full suite green; build exits 0.

---

## T5 — Heading-aware chunker with lenient frontmatter

**Goal:** turn one markdown file into deterministic search chunks that carry title, heading path, and tags. Fitted to the REAL corpus: ~64% of files have YAML frontmatter; tags appear as unquoted inline arrays (`tags: [orchestrator]`); headings are heavily used; wikilinks are rare (ignore them).

**Test first:** `engine/test/corpus-chunk.test.ts` (new):

```ts
import { chunkMarkdown, extractFrontmatter, MAX_CHUNK_CHARS } from "../src/kernel/corpus/chunk.js";
const META = { relPath: "a/b.md", vault: "v", realm: "business" as const };

it("extracts unquoted inline-array tags and title from real-corpus-style frontmatter", () => {
  const fm = extractFrontmatter("---\ntags: [orchestrator, seo]\nrealm: stamm-modules\n---\n# Standing Orders\nbody");
  expect(fm.tags).toEqual(["orchestrator", "seo"]);        // FAILS today: module does not exist
});
it("never throws on malformed or absent frontmatter", () => {
  expect(extractFrontmatter("---\n:::garbage\n---\nbody").tags).toEqual([]);
  expect(extractFrontmatter("no frontmatter at all").tags).toEqual([]);
});
it("splits on headings and records the heading path and start line", () => {
  const text = "# Title\nintro\n## Alpha\naaa\n## Beta\nbbb\n### Beta-child\nccc";
  const chunks = chunkMarkdown(text, META);
  expect(chunks.map(c => c.heading)).toEqual(["Title", "Title > Alpha", "Title > Beta", "Title > Beta > Beta-child"]);
  expect(chunks[0].title).toBe("Title");
  expect(chunks[2].text).toContain("bbb");
  expect(chunks[3].startLine).toBe(7);
});
it("splits oversize sections on paragraph boundaries under MAX_CHUNK_CHARS", () => {
  const para = "p".repeat(900);
  const text = "# T\n" + [para, para, para, para].join("\n\n");
  for (const c of chunkMarkdown(text, META)) expect(c.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
});
it("is deterministic (same input, same output, twice)", () => {
  const t = "---\ntags: [x]\n---\n# A\nb\n## C\nd";
  expect(chunkMarkdown(t, META)).toEqual(chunkMarkdown(t, META));
});
```

**Why it fails today:** module does not exist.

**Files to create:** `engine/src/kernel/corpus/chunk.ts`.

**Exact interfaces:**

```ts
// engine/src/kernel/corpus/chunk.ts
import type { Realm } from "../realm.js";

export interface CorpusChunkMeta { relPath: string; vault: string; realm: Realm; }
export interface CorpusChunk {
  relPath: string; vault: string; realm: Realm;
  title: string;      // first H1, else frontmatter title:, else basename without .md
  heading: string;    // " > "-joined heading path for the chunk ("" for pre-heading preamble)
  tags: string[];     // frontmatter tags, lenient-parsed, [] on any doubt
  text: string;       // chunk body, <= MAX_CHUNK_CHARS
  startLine: number;  // 1-based line in the ORIGINAL file (frontmatter included in count)
}
export interface Frontmatter { tags: string[]; title: string | null; }
export const MAX_CHUNK_CHARS: number; // 2000
export function extractFrontmatter(text: string): Frontmatter; // NEVER throws
export function chunkMarkdown(text: string, meta: CorpusChunkMeta): CorpusChunk[]; // pure, deterministic, no fs
```

Lenient tags parse: find `/^tags:\s*\[(.*)\]\s*$/m` inside the frontmatter block, split on `,`, trim, strip surrounding quotes, drop empties; also accept the JSON-style `tags: ["a","b"]` used by Janus memory files. Heading split on `/^#{1,3}\s/` only (h4+ stays inside its h3 chunk). Keep both functions under 50 lines — extract a private `splitSection` helper for the oversize-paragraph split.

**Commit:** `feat(corpus): heading-aware markdown chunker with lenient frontmatter`

**Done:** `npx vitest run test/corpus-chunk.test.ts` green; full suite green; build exits 0.

---

## T6 — Corpus FTS5 index: `reindexCorpus` + `searchCorpus`

**Goal:** a separate derived SQLite DB at `data/.index/corpus.db` — never the `mem` table — built from vaults via walker+chunker, searched with best-match-first ordering. Mirrors the established `skills/index-db.ts` pattern exactly.

**Test first:** `engine/test/corpus-index.test.ts` (new):

```ts
import { reindexCorpus, searchCorpus, corpusIndexPath } from "../src/kernel/corpus/index-db.js";
// beforeEach: dataRoot = mkdtemp + initData; vaultDir = mkdtemp with:
//   nara.md   → "# Nara Reopening\n## Pricing\nSonara camp dinner pricing is AED 700"
//   dogs.md   → "# Dogs\nVet appointment notes"
//   sneaky.md → "# Keys\ntoken sk-ABCD1234efgh5678ijklmnop"   (secret-bearing chunk)
// vaults = [{ name: "core", path: vaultDir, realm: "business", readonly: true }]

it("builds the index and finds a chunk by content, best match first", () => {
  const r = reindexCorpus(dataRoot, vaults);               // FAILS today: module does not exist
  expect(r.files).toBe(3);
  expect(r.chunks).toBeGreaterThanOrEqual(3);
  const hits = searchCorpus(dataRoot, "business", "sonara dinner pricing", 5);
  expect(hits[0].relPath).toBe("nara.md");
  expect(hits[0].heading).toContain("Pricing");
  expect(hits[0].snippet.toLowerCase()).toContain("pricing");
});
it("skips secret-bearing chunks and counts them", () => {
  const r = reindexCorpus(dataRoot, vaults);
  expect(r.secretsSkipped).toBeGreaterThanOrEqual(1);
  expect(searchCorpus(dataRoot, "business", "sk-ABCD1234efgh5678ijklmnop", 5)).toHaveLength(0);
});
it("realm-filters: personal search does not see a business vault; shared vaults are visible to both", () => {
  reindexCorpus(dataRoot, vaults);
  expect(searchCorpus(dataRoot, "personal", "sonara", 5)).toHaveLength(0);
});
it("is drop-and-rebuild (running twice does not duplicate)", () => {
  reindexCorpus(dataRoot, vaults);
  const before = searchCorpus(dataRoot, "business", "vet appointment", 5).length;
  reindexCorpus(dataRoot, vaults);
  expect(searchCorpus(dataRoot, "business", "vet appointment", 5).length).toBe(before);
});
it("returns [] with no index rather than throwing (searchCorpus) — tool layer adds the hint", () => {
  expect(searchCorpus(dataRoot, "business", "anything", 5)).toEqual([]);
});
```

**Why it fails today:** module does not exist.

**Files to create:** `engine/src/kernel/corpus/index-db.ts`.

**Exact interfaces:**

```ts
// engine/src/kernel/corpus/index-db.ts
import type { Realm } from "../realm.js";
import type { VaultConfig } from "./vaults.js";

export interface CorpusHit {
  vault: string; realm: Realm; relPath: string;
  title: string; heading: string; tags: string[];
  snippet: string;      // FTS5 snippet(corpus, ...) with match markers, <= ~300 chars
  startLine: number; bm25: number;
}
export interface IngestResult { files: number; chunks: number; secretsSkipped: number; skippedFiles: number; ms: number; }
export function corpusIndexPath(dataRoot: string): string;   // join(dataRoot, ".index", "corpus.db")
export function reindexCorpus(dataRoot: string, vaults: VaultConfig[]): IngestResult;
export function searchCorpus(dataRoot: string, realm: Realm, query: string, limit: number): CorpusHit[];
```

Contract: schema `CREATE VIRTUAL TABLE corpus USING fts5(vault UNINDEXED, realm UNINDEXED, relpath UNINDEXED, title, heading, tags, body, startline UNINDEXED)`; tags stored as `JSON.stringify` (same rationale as T2). `reindexCorpus`: mkdir `.index`, `rmSync` old DB (drop-and-rebuild, identical to memory/index-db.ts:69), then for each vault: `walkVault(vault.path, vault.exclude)` → `readFileSync` → `chunkMarkdown` → per chunk `containsSecret(chunk.text)` → skip+count or insert. Wrap all inserts in one `BEGIN`/`COMMIT` transaction — this is what makes 1,000+ files index in low single-digit seconds. `ms` from two `Date.now()` calls is acceptable here (CLI-facing measurement, not core logic); if the repo's no-`Date.now()` convention is enforced by a lint/test, take `now` timestamps as parameters instead — check `loop.test.ts` conventions first. `searchCorpus`: `WHERE (realm = ? OR realm = 'shared') AND corpus MATCH ? ORDER BY bm25 LIMIT ?` — bm25 ascending IS best-first (no composite score: corpus files have no importance/recency semantics; do not repeat the T1 bug by adding one). Copy the private `sanitizeQuery` used by memory/skills index files verbatim — three convention-consistent copies; consolidation is deliberately deferred to Step 2. Missing DB → return `[]` (mirrors `searchSkills`, line 58).

**Commit:** `feat(corpus): derived FTS5 corpus index — reindexCorpus + searchCorpus`

**Done:** `npx vitest run test/corpus-index.test.ts` green; full suite green; build exits 0.

---

## T7 — Bounded read-only reader + read-only tripwire

**Goal:** `readCorpusFile` — the only way corpus file content leaves disk verbatim — bounded, traversal-guarded, secret-gated; plus the static tripwire enforcing the read-only invariant over the whole corpus module.

**Test first:** `engine/test/corpus-read.test.ts` (new):

```ts
import { readCorpusFile, MAX_READ_BYTES, MAX_READ_LINES, MAX_READ_CHARS } from "../src/kernel/corpus/read.js";

it("returns a bounded slice with line accounting", () => {
  // fixture: 1000-line md file in the vault
  const r = readCorpusFile(vaults, "v", "big-but-legal.md", { offset: 10, limit: 20 });  // FAILS today: module missing
  expect(r.content.split("\n")).toHaveLength(20);
  expect(r.totalLines).toBe(1000);
  expect(r.truncated).toBe(true);
});
it("caps limit at MAX_READ_LINES and output at MAX_READ_CHARS", () => {
  const r = readCorpusFile(vaults, "v", "big-but-legal.md", { limit: 99999 });
  expect(r.content.split("\n").length).toBeLessThanOrEqual(MAX_READ_LINES);
  expect(r.content.length).toBeLessThanOrEqual(MAX_READ_CHARS);
});
it("refuses traversal, non-md, oversize, binary-sniffed, and secret-bearing reads", () => {
  expect(() => readCorpusFile(vaults, "v", "../outside.md")).toThrow(/traversal|invalid/i);
  expect(() => readCorpusFile(vaults, "v", "script.sh")).toThrow(/\.md/);
  expect(() => readCorpusFile(vaults, "v", "huge.md")).toThrow(/too large/i);       // fixture > MAX_READ_BYTES
  expect(() => readCorpusFile(vaults, "v", "binary.md")).toThrow(/binary/i);        // fixture with \0 in first 8KB
  expect(() => readCorpusFile(vaults, "v", "secret.md")).toThrow(/secret/i);        // fixture with sk-… token
});
it("READ-ONLY TRIPWIRE: no corpus source file imports a write-capable fs API", () => {
  // read every engine/src/kernel/corpus/*.ts; for files other than index-db.ts and vaults.ts,
  // assert !/writeFileSync|appendFile|createWriteStream|rmSync|unlinkSync|renameSync|mkdirSync|cpSync|truncate/
  // for index-db.ts assert writes are only mkdirSync/rmSync/DatabaseSync (its own .index dir);
  // for vaults.ts assert the only write is writeFileSync (the control/vaults.json config).
});
it("does not modify the vault: content hash and mtime identical after read+search+reindex", () => { /* hash before/after */ });
```

**Why it fails today:** module does not exist.

**Files to create:** `engine/src/kernel/corpus/read.ts`.

**Exact interfaces:**

```ts
// engine/src/kernel/corpus/read.ts
import type { VaultConfig } from "./vaults.js";

export interface CorpusReadResult {
  vault: string; relPath: string; content: string;
  totalLines: number; offset: number; limit: number; truncated: boolean;
}
export const MAX_READ_BYTES: number;  // 2 * 1024 * 1024
export const MAX_READ_LINES: number;  // 500 (default limit 200)
export const MAX_READ_CHARS: number;  // 40_000
export function readCorpusFile(
  vaults: VaultConfig[], vaultName: string, relPath: string,
  opts?: { offset?: number; limit?: number },   // offset 0-based line, defaults {0, 200}
): CorpusReadResult;
```

Contract order (fail closed at each step): `.md` allowlist check on relPath → `resolveVaultPath` (T3 chokepoint) → `statSync` size ≤ MAX_READ_BYTES → open `"r"` and NUL-sniff first 8 KB → full read, split lines, slice `[offset, offset+min(limit, MAX_READ_LINES))`, join, truncate to MAX_READ_CHARS → `containsSecret(content)` refuse if true → return. Keep under 50 lines by extracting a private `sniffBinary(fd)` helper.

**Commit:** `feat(corpus): bounded read-only vault reader + read-only tripwire test`

**Done:** `npx vitest run test/corpus-read.test.ts` green; full suite green; build exits 0.

---

## T8 — Tools: `corpus.search` and `corpus.read`

**Goal:** Janus gains its first file-access tools (there are currently exactly 12 tools and zero file readers).

**Test first:** `engine/test/tools-corpus.test.ts` (new), following `tools-handlers.test.ts` conventions (read that file first for the ctx/dispatch setup):

```ts
it("corpus.search returns hits after ingest, via validate+handler", async () => {
  // setup: tmp dataRoot + initData; tmp vault with nara.md; writeVaults; reindexCorpus
  const tool = V1_TOOLS.find(t => t.name === "corpus.search")!;   // FAILS today: tool does not exist
  const v = tool.validate({ query: "sonara pricing" });
  expect(v.ok).toBe(true);
  const res = await tool.handler((v as any).args, ctx);
  expect(res.ok).toBe(true);
  expect((res as any).data.hits[0].relPath).toBe("nara.md");
});
it("corpus.search with no index returns ok:false telling the operator to run janus ingest", async () => { ... expect(res.error).toMatch(/janus ingest/); });
it("corpus.read returns a bounded slice and refuses traversal as a ToolResult error (never throws)", async () => {
  const res = await readTool.handler({ vault: "core", path: "../etc/passwd" }, ctx);
  expect(res.ok).toBe(false);
  expect((res as any).error).toMatch(/traversal|invalid/i);
});
it("both tools are registered in V1_TOOLS with autonomy read", () => {
  expect(V1_TOOLS.filter(t => t.name.startsWith("corpus.")).map(t => t.autonomy)).toEqual(["read", "read"]);
});
```

**Why it fails today:** `handlers.ts` `V1_TOOLS` (line 417) contains no corpus tools.

**Files to create:** `engine/src/kernel/tools/corpus-tools.ts` (handlers.ts is already 431 lines — do not grow it past its responsibility). **Edit:** `engine/src/kernel/tools/handlers.ts` — import and append to `V1_TOOLS` (spread into a new array, no push). Also update any test asserting the exact tool count (grep `V1_TOOLS` and `12` in engine/test — `tools-registry.test.ts`, `capabilities` tests are likely candidates).

**Exact tool contracts:**

```ts
// engine/src/kernel/tools/corpus-tools.ts
export const corpusSearchTool: Tool; // name: "corpus.search", autonomy: "read"
//   args: { query: string (required, non-empty); limit?: number (1..20, default 8) }
//   data: { hits: CorpusHit[] }   — from searchCorpus(ctx.dataRoot, ctx.realm, query, limit)
//   vaults resolved via readVaults(ctx.dataRoot); ToolCtx needs NO changes.
//   [] hits AND corpus.db missing → { ok:false, error: "corpus index not built — run: janus ingest" }
//   [] hits with DB present → { ok:true, data:{ hits: [] } } (a real empty result is not an error)
export const corpusReadTool: Tool;   // name: "corpus.read", autonomy: "read"
//   args: { vault: string; path: string; offset?: number >=0; limit?: number 1..500 }
//   data: CorpusReadResult — from readCorpusFile(readVaults(ctx.dataRoot), vault, path, {offset, limit})
//   every throw from the chokepoint is caught and returned via wrapError-style { ok:false } — tools never throw
export const CORPUS_TOOLS: Tool[];    // [corpusSearchTool, corpusReadTool]
```

Descriptions matter (the model reads them): `corpus.search`: "Search the operator's mounted document vaults (their real notes and project files) for passages matching a query. Returns snippets with vault/path — follow up with corpus.read for full context." `corpus.read`: "Read a bounded slice of a file inside a mounted vault (read-only). Use vault + relative path from a corpus.search hit."

**Commit:** `feat(tools): corpus.search and corpus.read — Janus can see mounted files`

**Done:** `npx vitest run test/tools-corpus.test.ts` green; full suite green (tool-count assertions updated); build exits 0.

---

## T9 — CLI: `janus vault add|list`, `janus ingest`, `janus corpus search`

**Goal:** operator-side plumbing: mount a vault safely, build the index under the lock, verify without a model.

**Test first:** `engine/test/cli-corpus.test.ts` (new) — follow `cli.test.ts` / `cli-goals.test.ts` conventions for invoking the commander program with `--data <tmpRoot>`:

```ts
it("vault add validates and persists; vault list shows it", async () => { /* run(["vault","add","core", vaultDir, "--realm","business"]) then readVaults(dataRoot) has 1 entry */ });  // FAILS: no such command
it("vault add rejects a nonexistent path with a non-zero-style error", async () => { ... });
it("ingest builds corpus.db and reports files/chunks", async () => { /* stdout matches /ingest: \d+ files, \d+ chunks/ and existsSync(corpusIndexPath(dataRoot)) */ });
it("corpus search prints hits", async () => { /* after ingest, stdout contains "nara.md" */ });
```

**Why it fails today:** `janus.ts` registers no `vault`/`ingest`/`corpus` commands.

**Files to edit:** `engine/src/cli/janus.ts` (it is 1,542 lines — over the 800 house limit already; do NOT refactor it in this step, that is its own future task; add the three command groups in the established style, each action ≤ ~15 lines delegating to kernel functions).

**Exact commands:**

```
janus vault add <name> <path> --realm <business|personal|shared> [--data <root>]
    → writeVaults(dataRoot, [...readVaults(dataRoot).filter(v => v.name !== name),
        { name, path: resolve(path), realm, readonly: true }])
    prints: `vault: mounted "<name>" (read-only, realm <realm>) — run: janus ingest`
janus vault list [--data <root>]           → one line per vault: name, realm, path
janus ingest [--data <root>]               → withLock(dataRoot, "cli:ingest", now, () => reindexCorpus(dataRoot, readVaults(dataRoot)))
    prints: `ingest: <files> files, <chunks> chunks (<secretsSkipped> secret-bearing chunks skipped) in <ms>ms`
janus corpus search <query...> [--realm business] [--limit 8] [--data <root>]
    → searchCorpus; prints `<vault>/<relPath>:<startLine>  [<heading>]  <snippet>` per hit
```

`--realm` on `vault add` accepts `shared` too (it is a storage scope; use plain realm-string validation, NOT `resolveRealm`, which rejects "shared" — see realm.ts:11-18). `corpus search --realm` defaults to `business` and uses `resolveRealm`.

**Commit:** `feat(cli): janus vault add/list, janus ingest, janus corpus search`

**Done:** `npx vitest run test/cli-corpus.test.ts` green; full suite green; build exits 0. Manual spot-check: `npm run janus -- vault list --data /tmp/whatever` prints cleanly.

---

## T10 — Wire corpus hits into the chat turn (prompt injection + awareness)

**Goal:** each chat turn grounds itself: top corpus hits for the user's query are injected into the system prompt (like memory already is at prompt.ts:106-110), and the prompt names the mounted vaults so the model knows `corpus.search`/`corpus.read` exist and when to use them.

**Test first:** add to `engine/test/prompt-awareness.test.ts` or new `engine/test/prompt-corpus.test.ts` (prefer new file; read `prompt-awareness.test.ts` first for the buildSystemPrompt test setup):

```ts
it("injects top corpus hits for the query into the system prompt", () => {
  // setup: tmp dataRoot + initData; vault with nara.md ("Sonara camp dinner pricing is AED 700"); writeVaults; reindexCorpus
  const p = buildSystemPrompt(dataRoot, "business", "what is sonara dinner pricing", NOW);
  expect(p).toContain("## Possibly relevant files");     // FAILS today: prompt.ts knows nothing of corpus
  expect(p).toContain("nara.md");
  expect(p).toContain("corpus.read");                    // instruction to deepen via tool
});
it("omits the corpus section entirely when no vaults are mounted or no index exists", () => {
  const p = buildSystemPrompt(dataRoot, "business", "anything", NOW);
  expect(p).not.toContain("## Possibly relevant files");
});
it("names mounted vaults in the operational surface", () => {
  /* after mounting: */ expect(p).toContain('vault "core"');
});
```

**Why it fails today:** `buildSystemPrompt` assembles constitution/foundation/goals/usermodel/skills/memory only.

**Files to edit:** `engine/src/kernel/prompt.ts`. **Exact change:** a new private `renderCorpusBlock(dataRoot, realm, queryText): string` (<50 lines): `readVaults` → if none for realm, `""`; `searchCorpus(dataRoot, realm, queryText, 3)` → if empty, still emit a one-line vault-awareness sentence; else emit:

```
## Possibly relevant files (from the operator's mounted vaults — read-only)
- core/lucas-business/.../nara.md:12 [Nara Reopening > Pricing] — <snippet>
Use corpus.search to find more and corpus.read (vault + path) to read full context before answering questions about the operator's work.
```

Insert after the "## Relevant memory" block (prompt.ts:166-168), before `renderOperationalSurface`. Wrap the whole block in try/catch → `""` on error (prompt build must never die because an index is stale — matches the `renderUserModelBlock` best-effort pattern at line 45-52). No changes needed in `chat.ts`/`tools/loop.ts`: T8 already put the tools in `V1_TOOLS`, which `ChatSession.send` passes to `runToolLoop` (chat.ts:71-77) and `renderToolCatalog` already advertises (prompt.ts:172).

**Commit:** `feat(prompt): ground each chat turn with top corpus hits + vault awareness`

**Done:** `npx vitest run test/prompt-corpus.test.ts` green; full suite green; build exits 0.

---

## T11 — Delete the Acme fixture, mount the real corpus, prove it live

**Goal:** the step's finish line — Lucas asks Janus about his real work and gets an answer from his real files.

**Test first (for the deletion — the live part is manual verification):** this is data, not code; the repo-side test is the existing suite staying green. Procedure:

1. **Backup (data/ is gitignored — Build Law 6):** `cp /Users/lucasstamm/janus/data/memory/business/archival/2026-06-22-acme-corp-renews-their-contract-in-q3-20.md /private/tmp/claude-501/-Users-lucasstamm-Lucas/9a4503ee-d21a-4161-a529-08fdd39cc8d6/scratchpad/` then delete the original. Verify `data/memory/` has zero `.md` files left.
2. `npm run janus -- reindex` — rebuilds `memory.db` with the T2 schema (also purges Acme from the index). Expect: `reindex: indexed 0 records`.
3. Mount for real: `npm run janus -- vault add lucas-core /Users/lucasstamm/lucas-core --realm business`.
4. `npm run janus -- ingest` — expect `ingest: ~1015 files, <N> chunks (...skipped) in <ms>ms` with ms in the low thousands (11.5 MB total; single-transaction inserts). If `secretsSkipped > 0`, report the count — do not name the files' contents.
5. Deterministic dry-run without a model: `npm run janus -- corpus search "nara reopening marketing plan"` — expect hits under `lucas-business/PROJECTS/CLIENTS/nara-hospitality/`. Also `corpus search "thailand relocation"` — expect INBOX/relocation hits.
6. Live answer: `npm run janus -- chat --realm business`, ask "What did I decide about the Nara reopening pricing?" — Janus must ground on injected corpus hits and/or call `corpus.search`/`corpus.read`, and the reply must reference real file content. Paste the real transcript excerpt.
7. Full gates: `npm test` (all green, now ~145+ files) and `npm run build` (exit 0).

**Files touched:** none in `engine/` — only `data/` (gitignored) and the scratchpad backup.

**Commit:** `chore(data): retire acme fixture; real corpus mounted via vault config (data/ is local-only)` — this commit will contain only whatever tracked files changed (likely none; if literally nothing is tracked-dirty, skip the commit and say so rather than committing empty).

**Done:** the six command outputs above, real and pasted, plus the chat transcript excerpt.

---

## Sequencing and interface hand-offs (why a fresh implementer never re-derives)

- T1, T2 are independent of everything else (memory subsystem only) and land first because they de-risk ranking semantics reused conceptually in T6 ("bm25 ascending is best-first — no composite").
- T3 exports `VaultConfig`, `readVaults`, `writeVaults`, `vaultsForRealm`, `resolveVaultPath` — consumed verbatim by T4 (path base), T6 (`reindexCorpus(dataRoot, vaults)`), T7 (`readCorpusFile(vaults, ...)`), T8 (tools call `readVaults(ctx.dataRoot)`), T9 (CLI), T10 (prompt).
- T4 exports `WalkedFile`, `walkVault` — consumed only by T6.
- T5 exports `CorpusChunk`, `chunkMarkdown`, `extractFrontmatter` — consumed only by T6.
- T6 exports `CorpusHit`, `IngestResult`, `corpusIndexPath`, `reindexCorpus`, `searchCorpus` — consumed by T8, T9, T10.
- T7 exports `CorpusReadResult`, `readCorpusFile` — consumed by T8.
- T8 exports `CORPUS_TOOLS` merged into `V1_TOOLS` — consumed implicitly by the existing chat/tool loop and by T10's catalog rendering (already automatic).
- T9 and T10 are independent of each other; both require T6 (and T8 for T10's tool-name references). T11 requires everything.

Estimated wall-clock: 3–5 AI-hours total; the largest single task is T6.
