// engine/test/selfrepair-classify.test.ts
import { describe, it, expect } from "vitest";
import { classifyEngineDiff } from "../src/kernel/selfrepair/classify.js";
import type { RawDiffRecord } from "../src/kernel/control/worktree.js";
import type { ProtectedLock } from "../src/kernel/selfrepair/lock.js";

const NOW = "2026-07-12T00:00:00.000Z";

function rec(path: string, opts: Partial<RawDiffRecord> = {}): RawDiffRecord {
  return { oldMode: "100644", newMode: "100644", status: "M", path, ...opts };
}

// A tiny, self-contained lock fixture — NOT the real committed
// protected.lock.json — so this test never breaks when the real lockfile's
// governance surface grows.
const BASE_LOCK: ProtectedLock = {
  generatedAt: NOW,
  roots: ["engine/src/kernel/control/**"],
  fileList: ["engine/src/cli/janus.ts"],
  files: {
    "engine/src/kernel/control/gate.ts": "hash-gate",
    "engine/src/cli/janus.ts": "hash-janus",
    "protected.lock.json": "selfhash-value",
  },
  selfHash: "selfhash-value",
};

// The closure the classifier expects, derived from BASE_LOCK.files minus the
// self-referential "protected.lock.json" key.
const MATCHING_CLOSURE = ["engine/src/cli/janus.ts", "engine/src/kernel/control/gate.ts"];

function classify(records: RawDiffRecord[], overrides: { diffText?: string; candidateClosure?: string[] } = {}) {
  return classifyEngineDiff({
    records,
    diffText: overrides.diffText ?? "",
    lock: BASE_LOCK,
    candidateClosure: overrides.candidateClosure ?? MATCHING_CLOSURE,
  });
}

describe("classifyEngineDiff — Tier 0 hard-reject", () => {
  it("rejects a root package.json change, reason mentions build-chain", () => {
    const result = classify([rec("package.json")]);
    expect(result.tier).toBe("hard-reject");
    expect(result.reasons.some((r) => r.includes("build-chain"))).toBe(true);
  });

  it("rejects a nested package.json at any depth", () => {
    const result = classify([rec("x/package.json")]);
    expect(result.tier).toBe("hard-reject");
    expect(result.reasons.some((r) => r.includes("build-chain"))).toBe(true);
  });

  it("rejects engine/vitest.config.ts", () => {
    const result = classify([rec("engine/vitest.config.ts")]);
    expect(result.tier).toBe("hard-reject");
  });

  it("rejects engine/boot/shim.mjs", () => {
    const result = classify([rec("engine/boot/shim.mjs")]);
    expect(result.tier).toBe("hard-reject");
  });

  it("normalizes backslash paths before matching engine/boot/**", () => {
    const result = classify([rec("engine\\boot\\x.mjs")]);
    expect(result.tier).toBe("hard-reject");
  });

  it("rejects a symlink record regardless of path", () => {
    const result = classify([rec("engine/src/anything.ts", { newMode: "120000" })]);
    expect(result.tier).toBe("hard-reject");
  });

  it("rejects a mode flip (exec bit)", () => {
    const result = classify([
      rec("engine/src/kernel/panel/render-live.ts", { oldMode: "100644", newMode: "100755" }),
    ]);
    expect(result.tier).toBe("hard-reject");
  });

  it("rejects when the diff text shows a binary change on a source path", () => {
    const path = "engine/src/kernel/panel/render-live.ts";
    const diffText =
      `diff --git a/${path} b/${path}\nBinary files a/${path} and b/${path} differ\n`;
    const result = classify([rec(path)], { diffText });
    expect(result.tier).toBe("hard-reject");
  });

  it("worst tier wins on a mixed diff (one gated-shaped file + one tier-0 file)", () => {
    const result = classify([
      rec("engine/src/kernel/panel/render-live.ts"),
      rec("package.json"),
    ]);
    expect(result.tier).toBe("hard-reject");
  });
});

describe("classifyEngineDiff — FORBIDDEN", () => {
  it("rejects a path present in the lock's protected file set", () => {
    const result = classify([rec("engine/src/kernel/control/gate.ts")]);
    expect(result.tier).toBe("forbidden");
  });

  it("rejects engine/protected.lock.json itself", () => {
    const result = classify([rec("engine/protected.lock.json")]);
    expect(result.tier).toBe("forbidden");
  });

  it("rejects a closure-shape mismatch even when the diff only touches an unprotected file", () => {
    const result = classify(
      [rec("engine/src/kernel/panel/render-live.ts")],
      { candidateClosure: [...MATCHING_CLOSURE, "engine/src/kernel/control/extra.ts"] },
    );
    expect(result.tier).toBe("forbidden");
  });
});

describe("classifyEngineDiff — GATED", () => {
  it("classifies a lone panel file as gated when shapes match", () => {
    const result = classify([rec("engine/src/kernel/panel/render-live.ts")]);
    expect(result.tier).toBe("gated");
  });
});

describe("classifyEngineDiff — refusals", () => {
  it("refuses an out-of-scope path", () => {
    const result = classify([rec("docs/readme.md")]);
    expect(result.tier).toBe("refused");
    expect(result.reasons.some((r) => r.includes("out-of-scope"))).toBe(true);
  });

  it("refuses an empty record list", () => {
    const result = classify([]);
    expect(result.tier).toBe("refused");
  });
});
