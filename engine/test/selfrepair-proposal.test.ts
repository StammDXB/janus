// engine/test/selfrepair-proposal.test.ts
//
// EngineProposal — HMAC-stamped vault store (§1.5, Task 8). Forged tray
// cards cannot exist: every read re-verifies an HMAC anchored to a
// Keychain-only key (mirrors control/ledger.ts's dist-anchor convention,
// but scoped to its own key entry: "engine-proposal-v1"). Uses
// JANUS_CONTROL_HOME (auto-set per test by test/setup.ts) and a fresh
// InMemoryKeychain passed explicitly to every call — never the real
// macOS Keychain, never the real ~/.janus.
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import {
  writeEngineProposal,
  readEngineProposal,
  listOpenEngineProposals,
  EngineProposalTamperedError,
  type EngineProposal,
} from "../src/kernel/selfrepair/proposal.js";
import { engineProposalsDir } from "../src/kernel/control/paths.js";

function fixtureProposal(overrides: Partial<EngineProposal> = {}): EngineProposal {
  return {
    id: "engine-fix-truth-strip",
    intent: "the killswitch button does nothing",
    realm: "business",
    affectedFiles: ["engine/src/kernel/panel/render-live.ts"],
    diff: "diff --git a/engine/src/kernel/panel/render-live.ts b/...\n",
    evalCaseId: null,
    createdAt: "2026-07-12T10:00:00Z",
    kind: "engine-change",
    tier: "gated",
    diffSha256: "a".repeat(64),
    baseHead: "b".repeat(40),
    evidence: {
      build: { ok: true, output: "" },
      redProof: { ok: true, failedOnHead: ["engine/test/x.test.ts"] },
      noNewRed: { ok: true, newlyFailing: [], retried: [] },
      tamperGuard: { ok: true, restoredTests: [], deletedTests: [] },
    },
    auditorVerdict: "PASS",
    ...overrides,
  };
}

describe("EngineProposal vault store", () => {
  it("writes under <controlHome>/engine-proposals/<id>.json with an hmac field and round-trips", () => {
    const kc = new InMemoryKeychain();
    const proposal = fixtureProposal();
    const path = writeEngineProposal(proposal, kc);

    expect(path).toContain(engineProposalsDir());
    expect(path).toContain("engine-fix-truth-strip.json");

    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    expect(onDisk.hmac).toMatch(/^[0-9a-f]{64}$/);

    const read = readEngineProposal(proposal.id, kc);
    expect(read.id).toBe(proposal.id);
    expect(read.diffSha256).toBe(proposal.diffSha256);
    expect(read.tier).toBe("gated");
  });

  it("throws EngineProposalTamperedError when one byte of the stored diffSha256 is flipped", () => {
    const kc = new InMemoryKeychain();
    const proposal = fixtureProposal({ id: "engine-fix-tamper" });
    const path = writeEngineProposal(proposal, kc);

    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    onDisk.diffSha256 = "f" + onDisk.diffSha256.slice(1);
    writeFileSync(path, JSON.stringify(onDisk, null, 2) + "\n");

    expect(() => readEngineProposal(proposal.id, kc)).toThrow(EngineProposalTamperedError);
  });

  it("fails closed (throws) when the keychain has no key for this store, never returning unverified data", () => {
    const kc = new InMemoryKeychain();
    const proposal = fixtureProposal({ id: "engine-fix-no-key" });
    writeEngineProposal(proposal, kc);

    const freshKeychain = new InMemoryKeychain(); // no key stored
    expect(() => readEngineProposal(proposal.id, freshKeychain)).toThrow(EngineProposalTamperedError);
  });

  it("listOpenEngineProposals excludes applied and rejected dispositions", () => {
    const kc = new InMemoryKeychain();
    writeEngineProposal(fixtureProposal({ id: "engine-fix-open" }), kc);
    writeEngineProposal(fixtureProposal({ id: "engine-fix-applied", disposition: "applied" }), kc);
    writeEngineProposal(fixtureProposal({ id: "engine-fix-rejected", disposition: "rejected" }), kc);

    const open = listOpenEngineProposals(kc);
    expect(open.map((p) => p.id).sort()).toEqual(["engine-fix-open"]);
  });

  it("id validation mirrors PROPOSAL_ID_RE semantics — path traversal is pinned", () => {
    const kc = new InMemoryKeychain();
    expect(() => readEngineProposal("../../control/config", kc)).toThrow(/invalid engine proposal id/);
    expect(() => writeEngineProposal(fixtureProposal({ id: ".." }), kc)).toThrow(/invalid engine proposal id/);
  });
});
