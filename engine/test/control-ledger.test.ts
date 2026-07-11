import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { appendLedger, readLedger, verifyLedger, ledgerPath } from "../src/kernel/control/ledger.js";

// Control-plane home is isolated per-test via engine/test/setup.ts
// (JANUS_CONTROL_HOME set to a fresh tmpdir in beforeEach). No test here
// ever threads a dataRoot — the ledger has none.
describe("BC8 autonomy ledger (hash-chained, append-only)", () => {
  it("writes the ledger under JANUS_CONTROL_HOME, independent of any dataRoot", () => {
    appendLedger({ type: "t", detail: "x" }, "2026-07-11T10:00:00Z");
    expect(ledgerPath().startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);
    expect(existsSync(ledgerPath())).toBe(true);
  });

  it("appends entries with monotonic seq and a genesis-rooted hash chain", () => {
    const a = appendLedger({ type: "model-call", detail: "first" }, "2026-06-22T10:00:00Z");
    const b = appendLedger({ type: "pause", detail: "second", autonomyLevel: "OPERATOR" }, "2026-06-22T10:01:00Z");
    expect(a.seq).toBe(1);
    expect(b.seq).toBe(2);
    expect(a.prevHash).toBe("0".repeat(64));
    expect(b.prevHash).toBe(a.hash);
    expect(readLedger()).toHaveLength(2);
  });

  it("verifyLedger passes for an untampered chain", () => {
    appendLedger({ type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    appendLedger({ type: "model-call", detail: "y" }, "2026-06-22T10:00:01Z");
    expect(verifyLedger()).toEqual({ ok: true });
  });

  it("verifyLedger detects a tampered entry", () => {
    appendLedger({ type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    appendLedger({ type: "model-call", detail: "y" }, "2026-06-22T10:00:01Z");
    const path = ledgerPath();
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const tampered = JSON.parse(lines[0]);
    tampered.detail = "MUTATED";
    lines[0] = JSON.stringify(tampered);
    writeFileSync(path, lines.join("\n") + "\n");
    expect(verifyLedger()).toEqual({ ok: false, brokenAt: 1 });
  });

  it("readLedger returns [] when no ledger exists yet", () => {
    expect(readLedger()).toEqual([]);
  });

  it("ignores fields outside the canonical tuple (extra-field injection does not break verify)", () => {
    appendLedger({ type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    const path = ledgerPath();
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const obj = JSON.parse(lines[0]);
    obj.injectedField = "evil"; // not part of the canonical hash tuple — consumers never read it
    lines[0] = JSON.stringify(obj);
    writeFileSync(path, lines.join("\n") + "\n");
    expect(verifyLedger()).toEqual({ ok: true });
  });

  it("detects an isolated mid-chain prevHash link tamper (brokenAt the linked entry)", () => {
    appendLedger({ type: "model-call", detail: "x" }, "2026-06-22T10:00:00Z");
    appendLedger({ type: "model-call", detail: "y" }, "2026-06-22T10:00:01Z");
    const path = ledgerPath();
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const e2 = JSON.parse(lines[1]);
    e2.prevHash = "f".repeat(64); // break only the chain link
    lines[1] = JSON.stringify(e2);
    writeFileSync(path, lines.join("\n") + "\n");
    expect(verifyLedger()).toEqual({ ok: false, brokenAt: 2 });
  });

  it("chain verifies and seq is contiguous across many appends (tail-read safe)", () => {
    for (let i = 0; i < 5; i++) appendLedger({ type: "t", detail: `e${i}` }, "2026-06-24T10:00:00Z");
    const all = readLedger();
    expect(all.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(verifyLedger().ok).toBe(true);
  });
});
