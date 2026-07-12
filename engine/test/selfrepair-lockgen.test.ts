// engine/test/selfrepair-lockgen.test.ts
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeProtectedSet, renderLock } from "../src/kernel/selfrepair/lock.js";

const fixtureRoot = join(process.cwd(), "test/fixtures/lockgen");

function hashFile(rel: string): string {
  return createHash("sha256").update(readFileSync(join(fixtureRoot, rel))).digest("hex");
}

describe("computeProtectedSet", () => {
  it("follows imports from closure roots but not from file-level entries", () => {
    const set = computeProtectedSet(fixtureRoot, ["a.ts", "c.ts"], ["d.ts"]);
    expect(set).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"]);
    expect(set).not.toContain("e.ts");
  });

  // Finding #3 (self-repair security review): a file-level entry is a LEAF —
  // its own bytes are protected, but its imports must NEVER be followed, even
  // when the same file is also reachable transitively from an import-following
  // closure root. Here f.ts (a followed root) imports d.ts (a file-level leaf),
  // and d.ts imports e.ts. e.ts must stay OUT of the protected set: otherwise a
  // followed root silently drags a leaf's entire import subtree into FORBIDDEN,
  // over-protecting the whole panel graph (render-live/data/markdown/style) and
  // gutting the GATED editable surface the plan intends.
  it("treats file-level entries as leaves even when a followed root reaches them", () => {
    const set = computeProtectedSet(fixtureRoot, ["f.ts"], ["d.ts"]);
    expect(set).toContain("d.ts");
    expect(set).toContain("f.ts");
    expect(set).not.toContain("e.ts");
  });
});

describe("renderLock", () => {
  const baseArgs = {
    set: ["a.ts", "b.ts", "c.ts", "d.ts"],
    roots: ["a.ts", "c.ts"],
    fileList: ["d.ts"],
    hashFile,
    generatorPath: "scripts/gen-protected-lock.ts",
    now: "2026-07-12T00:00:00.000Z",
  };

  it("lists itself (via selfHash) and its generator (via real content hash)", () => {
    const lock = renderLock(baseArgs);
    expect(lock.files["protected.lock.json"]).toBe(lock.selfHash);
    expect(lock.files["scripts/gen-protected-lock.ts"]).toMatch(/^[a-f0-9]{64}$/);
  });

  it("is byte-identical across two runs with the same inputs", () => {
    const l1 = renderLock(baseArgs);
    const l2 = renderLock(baseArgs);
    expect(JSON.stringify(l1)).toBe(JSON.stringify(l2));
  });

  it("selfHash and file hashes are independent of the wall-clock `now` value", () => {
    // The real generator calls `new Date().toISOString()` on every invocation,
    // so two regenerations of an UNCHANGED source tree must still agree on
    // everything except `generatedAt` itself — otherwise `--check` (and the
    // "regenerating produces zero git diff" build requirement) can never
    // pass twice in a row.
    const l1 = renderLock({ ...baseArgs, now: "2026-01-01T00:00:00.000Z" });
    const l2 = renderLock({ ...baseArgs, now: "2099-12-31T23:59:59.999Z" });
    expect(l2.selfHash).toBe(l1.selfHash);
    expect(l2.files).toEqual(l1.files);
  });
});
