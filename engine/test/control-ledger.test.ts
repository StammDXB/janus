import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { appendLedger, readLedger, verifyLedger, ledgerPath, setLedgerKeychain } from "../src/kernel/control/ledger.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";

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

// Task 10 — HMAC anchor: a full file rewrite cannot re-chain the ledger.
// Each test injects its own explicit InMemoryKeychain via setLedgerKeychain
// (the ambient default from engine/test/setup.ts would otherwise mask the
// "key missing" scenario).
describe("BC8 ledger HMAC anchor (Task 10)", () => {
  it("appends entries with a 64-hex hmac; verifyLedger passes when the key is present", () => {
    setLedgerKeychain(new InMemoryKeychain());
    const a = appendLedger({ type: "t", detail: "1" }, "2026-07-11T10:00:00Z");
    const b = appendLedger({ type: "t", detail: "2" }, "2026-07-11T10:00:01Z");
    expect(a.hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(b.hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyLedger()).toEqual({ ok: true });
  });

  it("detects a forged appended entry: attacker recomputes a valid hash/prevHash chain but has no key to forge a matching hmac", () => {
    setLedgerKeychain(new InMemoryKeychain());
    appendLedger({ type: "t", detail: "1" }, "2026-07-11T10:00:00Z");
    const legit = appendLedger({ type: "t", detail: "2" }, "2026-07-11T10:00:01Z");
    const path = ledgerPath();
    // The canonical hash algorithm is not secret, so an attacker with plain
    // file-write access can recompute a fully valid hash/prevHash for a
    // forged entry. Without the HMAC key (Keychain-only), the best they can
    // do is reuse an old hmac string — which won't match the new hash.
    const forgedBase = {
      seq: 3, ts: "2026-07-11T10:00:02Z", type: "t", detail: "FORGED",
      autonomyLevel: null, verdict: null, payload: null, prevHash: legit.hash,
    };
    const forgedHash = createHash("sha256")
      .update(JSON.stringify([
        forgedBase.seq, forgedBase.ts, forgedBase.type, forgedBase.detail,
        forgedBase.autonomyLevel, forgedBase.verdict, forgedBase.payload, forgedBase.prevHash,
      ]))
      .digest("hex");
    const forged = { ...forgedBase, hash: forgedHash, hmac: legit.hmac };
    appendFileSync(path, JSON.stringify(forged) + "\n");
    expect(verifyLedger()).toEqual({ ok: false, brokenAt: 3, reason: "hmac-invalid" });
  });

  it("fails closed when the HMAC key is missing entirely (verifyLedger never creates it)", () => {
    setLedgerKeychain(new InMemoryKeychain());
    appendLedger({ type: "t", detail: "1" }, "2026-07-11T10:00:00Z");
    setLedgerKeychain(new InMemoryKeychain()); // fresh keychain, no key stored
    expect(verifyLedger()).toEqual({ ok: false, reason: "hmac-key-missing" });
  });

  it("still catches a plain content tamper (chain check runs before the hmac check)", () => {
    setLedgerKeychain(new InMemoryKeychain());
    appendLedger({ type: "t", detail: "x" }, "2026-07-11T10:00:00Z");
    appendLedger({ type: "t", detail: "y" }, "2026-07-11T10:00:01Z");
    const path = ledgerPath();
    const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
    const tampered = JSON.parse(lines[0]);
    tampered.detail = "MUTATED";
    lines[0] = JSON.stringify(tampered);
    writeFileSync(path, lines.join("\n") + "\n");
    expect(verifyLedger()).toEqual({ ok: false, brokenAt: 1 });
  });
});
