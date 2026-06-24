import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendLedger, readLedger, verifyLedger, ledgerPath } from "../src/kernel/control/ledger.js";

describe("BC8 autonomy ledger (hash-chained, append-only)", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-ledger-")); });

  it("appends entries with monotonic seq and a genesis-rooted hash chain", () => {
    const a = appendLedger(dir, { type: "model-call", detail: "first" }, "2026-06-22T10:00:00Z");
    const b = appendLedger(dir, { type: "pause", detail: "second", autonomyLevel: "OPERATOR" }, "2026-06-22T10:01:00Z");
    expect(a.seq).toBe(1);
    expect(b.seq).toBe(2);
    expect(a.prevHash).toBe("0".repeat(64));
    expect(b.prevHash).toBe(a.hash);
    expect(readLedger(dir)).toHaveLength(2);
  });

  it("verifyLedger passes for an untampered chain", () => {
    appendLedger(dir, { type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    appendLedger(dir, { type: "model-call", detail: "y" }, "2026-06-22T10:00:01Z");
    expect(verifyLedger(dir)).toEqual({ ok: true });
  });

  it("verifyLedger detects a tampered entry", () => {
    appendLedger(dir, { type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    appendLedger(dir, { type: "model-call", detail: "y" }, "2026-06-22T10:00:01Z");
    const path = ledgerPath(dir);
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const tampered = JSON.parse(lines[0]);
    tampered.detail = "MUTATED";
    lines[0] = JSON.stringify(tampered);
    writeFileSync(path, lines.join("\n") + "\n");
    expect(verifyLedger(dir)).toEqual({ ok: false, brokenAt: 1 });
  });

  it("readLedger returns [] when no ledger exists yet", () => {
    expect(readLedger(dir)).toEqual([]);
  });

  it("ignores fields outside the canonical tuple (extra-field injection does not break verify)", () => {
    appendLedger(dir, { type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    const path = ledgerPath(dir);
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const obj = JSON.parse(lines[0]);
    obj.injectedField = "evil"; // not part of the canonical hash tuple — consumers never read it
    lines[0] = JSON.stringify(obj);
    writeFileSync(path, lines.join("\n") + "\n");
    expect(verifyLedger(dir)).toEqual({ ok: true });
  });

  it("detects an isolated mid-chain prevHash link tamper (brokenAt the linked entry)", () => {
    appendLedger(dir, { type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    appendLedger(dir, { type: "model-call", detail: "y" }, "2026-06-22T10:00:01Z");
    const path = ledgerPath(dir);
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const e2 = JSON.parse(lines[1]);
    e2.prevHash = "f".repeat(64); // break only the chain link
    lines[1] = JSON.stringify(e2);
    writeFileSync(path, lines.join("\n") + "\n");
    expect(verifyLedger(dir)).toEqual({ ok: false, brokenAt: 2 });
  });

  it("chain verifies and seq is contiguous across many appends (tail-read safe)", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-ledger-"));
    for (let i = 0; i < 5; i++) appendLedger(d, { type: "t", detail: `e${i}` }, "2026-06-24T10:00:00Z");
    const all = readLedger(d);
    expect(all.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(verifyLedger(d).ok).toBe(true);
  });
});
