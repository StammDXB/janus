// engine/test/usermodel-model.test.ts
// TDD for Task 1: UserModel artifact (files-as-truth, scored entries)
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  userModelPath,
  readUserModel,
  writeUserModel,
  addEntry,
  scoreEntry,
} from "../src/kernel/usermodel/model.js";
import { initData } from "../src/cli/init.js";

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), "janus-um-"));
}

describe("usermodel/model — UserModel artifact", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = tmpDir();
    // Seed the data tree so foundation/{realm} dirs exist
    initData(dataRoot);
  });

  // ── round-trip: write → read preserves ALL fields ──────────────────────
  it("round-trip write→read preserves all fields", () => {
    const now = "2026-06-25T10:00:00.000Z";
    const entry = {
      section: "pattern" as const,
      text: "he reviews drafts late at night",
      confidence: 0.8,
      provenance: "observed" as const,
    };
    const added = addEntry(dataRoot, "business", entry, now);

    const model = readUserModel(dataRoot, "business");
    expect(model.entries).toHaveLength(1);
    const e = model.entries[0];

    expect(e.id).toBe(added.id);
    expect(e.section).toBe("pattern");
    expect(e.text).toBe("he reviews drafts late at night");
    expect(e.confidence).toBe(added.confidence);
    expect(e.provenance).toBe("observed");
    expect(e.createdAt).toBe(now);
    expect(e.lastConfirmedAt).toBe(now);
    expect(e.hits).toBe(0);
    expect(e.misses).toBe(0);
  });

  // ── round-trip preserves all four sections ────────────────────────────
  it("round-trip preserves entries in all four sections", () => {
    const now = "2026-06-25T11:00:00.000Z";
    addEntry(dataRoot, "business", { section: "pattern", text: "morning standup", confidence: 0.7, provenance: "observed" }, now);
    addEntry(dataRoot, "business", { section: "standard", text: "always cite sources", confidence: 0.9, provenance: "stated" }, now);
    addEntry(dataRoot, "business", { section: "in-flight", text: "nara reopening plan", confidence: 0.5, provenance: "observed" }, now);
    addEntry(dataRoot, "business", { section: "prediction", text: "when Mondays → needs standup brief", confidence: 0.6, provenance: "observed" }, now);

    const model = readUserModel(dataRoot, "business");
    expect(model.entries).toHaveLength(4);
    const sections = model.entries.map((e) => e.section);
    expect(sections).toContain("pattern");
    expect(sections).toContain("standard");
    expect(sections).toContain("in-flight");
    expect(sections).toContain("prediction");
  });

  // ── secret in text throws + nothing written ────────────────────────────
  it("throws when text contains a secret and nothing is written", () => {
    const before = existsSync(userModelPath(dataRoot, "business"))
      ? readFileSync(userModelPath(dataRoot, "business"), "utf8")
      : null;

    expect(() =>
      addEntry(
        dataRoot,
        "business",
        {
          section: "standard",
          text: "my api_key=sk-secret12345678",
          confidence: 0.5,
          provenance: "stated",
        },
        "2026-06-25T12:00:00.000Z",
      ),
    ).toThrow();

    // file should not have been created or modified
    const after = existsSync(userModelPath(dataRoot, "business"))
      ? readFileSync(userModelPath(dataRoot, "business"), "utf8")
      : null;
    expect(after).toBe(before);
  });

  // ── realm "shared" throws ──────────────────────────────────────────────
  it("throws for realm shared on readUserModel", () => {
    expect(() => readUserModel(dataRoot, "shared" as never)).toThrow(
      /realm must be business\|personal/,
    );
  });

  it("throws for realm shared on writeUserModel", () => {
    expect(() =>
      writeUserModel(
        dataRoot,
        "shared" as never,
        { realm: "shared" as never, updatedAt: "", entries: [] },
        "2026-06-25T00:00:00.000Z",
      ),
    ).toThrow(/realm must be business\|personal/);
  });

  it("throws for realm shared on addEntry", () => {
    expect(() =>
      addEntry(
        dataRoot,
        "shared" as never,
        { section: "pattern", text: "some text", confidence: 0.5, provenance: "observed" },
        "2026-06-25T00:00:00.000Z",
      ),
    ).toThrow(/realm must be business\|personal/);
  });

  it("throws for realm shared on scoreEntry", () => {
    expect(() =>
      scoreEntry(dataRoot, "shared" as never, "pat-12345678", "hit", "2026-06-25T00:00:00.000Z"),
    ).toThrow(/realm must be business\|personal/);
  });

  // ── assertNoCrossRealm: business write does not produce personal file ──
  it("business write does not produce a personal model file", () => {
    addEntry(
      dataRoot,
      "business",
      { section: "pattern", text: "works early mornings", confidence: 0.7, provenance: "observed" },
      "2026-06-25T00:00:00.000Z",
    );
    // personal model should still be absent (init seeds empty placeholder)
    // init now seeds empty USER-MODEL.md, so we check it has 0 entries
    const personal = readUserModel(dataRoot, "personal");
    expect(personal.entries).toHaveLength(0);
  });

  // ── readUserModel propagates non-ENOENT errors (fix #2) ──────────────
  it("readUserModel throws when USER-MODEL.md path is a directory (EISDIR)", () => {
    // Replace the USER-MODEL.md file with a directory so readFileSync throws EISDIR
    const p = userModelPath(dataRoot, "business");
    // The init already created the file; remove + replace with dir
    const { unlinkSync } = require("node:fs") as typeof import("node:fs");
    unlinkSync(p);
    mkdirSync(p);   // now p is a directory — readFileSync will throw EISDIR
    expect(() => readUserModel(dataRoot, "business")).toThrow();
  });

  // ── writeUserModel rejects model.realm mismatch (fix #3) ─────────────
  it("writeUserModel throws when model.realm does not match target realm", () => {
    expect(() =>
      writeUserModel(
        dataRoot,
        "personal",
        { realm: "business", updatedAt: "", entries: [] },
        "2026-06-25T00:00:00.000Z",
      ),
    ).toThrow(/model\.realm "business" does not match target realm "personal"/);
  });

  // ── scoreEntry hit raises confidence + bumps hits ─────────────────────
  it("scoreEntry hit raises confidence and bumps hits", () => {
    const now = "2026-06-25T10:00:00.000Z";
    const added = addEntry(
      dataRoot,
      "business",
      { section: "prediction", text: "when Mondays → needs standup", confidence: 0.5, provenance: "observed" },
      now,
    );
    const scoreNow = "2026-06-25T11:00:00.000Z";
    const scored = scoreEntry(dataRoot, "business", added.id, "hit", scoreNow);

    // hit: confidence = clamp01(0.5 + (1 - 0.5) * 0.34) = 0.5 + 0.17 = 0.67
    expect(scored.confidence).toBeCloseTo(0.67, 5);
    expect(scored.hits).toBe(1);
    expect(scored.misses).toBe(0);
    expect(scored.lastConfirmedAt).toBe(scoreNow);

    // verify persisted
    const model = readUserModel(dataRoot, "business");
    const e = model.entries.find((x) => x.id === added.id)!;
    expect(e.confidence).toBeCloseTo(0.67, 5);
    expect(e.hits).toBe(1);
  });

  // ── scoreEntry miss lowers confidence + bumps misses ─────────────────
  it("scoreEntry miss lowers confidence and bumps misses", () => {
    const now = "2026-06-25T10:00:00.000Z";
    const added = addEntry(
      dataRoot,
      "business",
      { section: "prediction", text: "when Mondays → needs standup", confidence: 0.5, provenance: "observed" },
      now,
    );
    const scoreNow = "2026-06-25T11:00:00.000Z";
    const scored = scoreEntry(dataRoot, "business", added.id, "miss", scoreNow);

    // miss: confidence = clamp01(0.5 * 0.66) = 0.33
    expect(scored.confidence).toBeCloseTo(0.33, 5);
    expect(scored.hits).toBe(0);
    expect(scored.misses).toBe(1);
    expect(scored.lastConfirmedAt).toBe(scoreNow);
  });

  // ── scoreEntry id not found throws ────────────────────────────────────
  it("scoreEntry throws when id not found", () => {
    expect(() =>
      scoreEntry(dataRoot, "business", "pat-notexist", "hit", "2026-06-25T00:00:00.000Z"),
    ).toThrow(/entry pat-notexist not found/);
  });

  // ── hand-edited malformed line is skipped not fatal ───────────────────
  it("skips malformed lines in the file (tolerates hand edits)", async () => {
    const now = "2026-06-25T10:00:00.000Z";
    // Write a valid model first
    addEntry(
      dataRoot,
      "business",
      { section: "pattern", text: "morning standup", confidence: 0.7, provenance: "observed" },
      now,
    );
    // Inject a malformed line directly into the file
    const p = userModelPath(dataRoot, "business");
    const current = readFileSync(p, "utf8");
    const withBadLine = current + "\n## pattern\n- [this is NOT parseable]\n";
    const { writeFileSync } = await import("node:fs");
    writeFileSync(p, withBadLine, "utf8");

    // Should parse without throwing and return the good entry
    const model = readUserModel(dataRoot, "business");
    expect(model.entries.length).toBeGreaterThanOrEqual(1);
    expect(model.entries.some((e) => e.text === "morning standup")).toBe(true);
  });

  // ── addEntry deduplicates ─────────────────────────────────────────────
  it("addEntry dedupes: same text → same id, no second entry written", () => {
    const now = "2026-06-25T10:00:00.000Z";
    const e1 = addEntry(
      dataRoot,
      "business",
      { section: "pattern", text: "morning standup", confidence: 0.7, provenance: "observed" },
      now,
    );
    const e2 = addEntry(
      dataRoot,
      "business",
      { section: "pattern", text: "morning standup", confidence: 0.9, provenance: "stated" },
      now,
    );
    expect(e2.id).toBe(e1.id);
    const model = readUserModel(dataRoot, "business");
    const matching = model.entries.filter((e) => e.id === e1.id);
    expect(matching).toHaveLength(1);
  });

  // ── empty model returns empty entries ─────────────────────────────────
  it("readUserModel returns empty entries when file absent", () => {
    // Use a fresh dataRoot without init to ensure file is absent
    const freshRoot = tmpDir();
    // Don't call initData — so no USER-MODEL.md exists
    // foundation dir also doesn't exist — readUserModel should handle gracefully
    const model = readUserModel(freshRoot, "business");
    expect(model.entries).toHaveLength(0);
    expect(model.realm).toBe("business");
    expect(model.updatedAt).toBe("");
  });

  // ── init seeds USER-MODEL.md in both realms ───────────────────────────
  it("init seeds an empty USER-MODEL.md in both realms", () => {
    // initData was already called in beforeEach
    const businessPath = userModelPath(dataRoot, "business");
    const personalPath = userModelPath(dataRoot, "personal");
    expect(existsSync(businessPath)).toBe(true);
    expect(existsSync(personalPath)).toBe(true);

    const bm = readUserModel(dataRoot, "business");
    const pm = readUserModel(dataRoot, "personal");
    expect(bm.entries).toHaveLength(0);
    expect(pm.entries).toHaveLength(0);
  });

  // ── id derivation: section prefix + sha256 ────────────────────────────
  it("id is section-prefix + 8 hex chars from sha256 of text", () => {
    const now = "2026-06-25T10:00:00.000Z";
    const pat = addEntry(
      dataRoot,
      "business",
      { section: "pattern", text: "text-abc", confidence: 0.5, provenance: "observed" },
      now,
    );
    expect(pat.id).toMatch(/^pat-[0-9a-f]{8}$/);

    const sta = addEntry(
      dataRoot,
      "business",
      { section: "standard", text: "text-def", confidence: 0.5, provenance: "observed" },
      now,
    );
    expect(sta.id).toMatch(/^sta-[0-9a-f]{8}$/);

    const inf = addEntry(
      dataRoot,
      "business",
      { section: "in-flight", text: "text-ghi", confidence: 0.5, provenance: "observed" },
      now,
    );
    expect(inf.id).toMatch(/^in--[0-9a-f]{8}$/);

    const pre = addEntry(
      dataRoot,
      "business",
      { section: "prediction", text: "text-jkl", confidence: 0.5, provenance: "observed" },
      now,
    );
    expect(pre.id).toMatch(/^pre-[0-9a-f]{8}$/);
  });

  // ── userModelPath returns correct path ───────────────────────────────
  it("userModelPath returns foundation/{realm}/USER-MODEL.md", () => {
    const p = userModelPath(dataRoot, "business");
    expect(p).toMatch(/foundation\/business\/USER-MODEL\.md$/);
  });
});
