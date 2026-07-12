// engine/test/panel-engine-proposal.test.ts — TDD: written before the T12 implementation.
//
// Panel surface for engine proposals (§1.5, Task 12): gatherPanelData exposes
// an `engineProposals` card list (HMAC-verified via selfrepair/proposal.ts —
// a tampered stored record is surfaced as `tampered: true` and stripped of
// every field an operator or the approve button could act on); renderCockpitNode's
// `proposal-inbox` component renders intent, an "engine" class chip, the four
// evidence chips, a collapsed diff, a hash-pinned Approve button, and a Try-it
// link ONLY when a live `candidate.pid.json` names this proposal; runPanelAction
// routes `engine-*` ids to applyEngineProposal (seam-injected here), never to
// the skill/panel-layout applySkill path.
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import { engineProposalsDir, candidatePidPath } from "../src/kernel/control/paths.js";
import { writeEngineProposal, type EngineProposal } from "../src/kernel/selfrepair/proposal.js";
import { gatherPanelData, type PanelData } from "../src/kernel/panel/data.js";
import { renderCockpitNode } from "../src/kernel/panel/render-live.js";
import { runPanelAction } from "../src/kernel/panel/actions.js";
import { readLedger } from "../src/kernel/control/ledger.js";

const NOW = "2026-07-12T00:00:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-panel-engine-proposal-"));
  initData(d);
  return d;
}

function fixtureProposal(overrides: Partial<EngineProposal> = {}): EngineProposal {
  return {
    id: "engine-fix-truth-strip",
    intent: "the killswitch button does nothing",
    realm: "business",
    affectedFiles: ["engine/src/kernel/panel/render-live.ts"],
    diff: "diff --git a/engine/src/kernel/panel/render-live.ts b/...\n+fixed\n",
    evalCaseId: null,
    createdAt: "2026-07-12T09:00:00Z",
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

const basePanelData: Omit<PanelData, "engineProposals"> = {
  killswitch: { paused: false, reason: "" },
  budget: { day: "2026-07-12", calls: 1, callCap: 300, tokens: 100, tokenCap: 5000000, costUSD: 0.01 },
  coverage: { coverageRatio: 1, passRate: 1, pass: true, caseCount: 20 },
  proposals: [],
  ledger: [],
  anticipation: { readiness: null, items: [] } as never,
};

describe("gatherPanelData — engine proposals", () => {
  it("includes an engineProposals card for a valid stored EngineProposal", async () => {
    const dataRoot = makeScratch();
    const kc = new InMemoryKeychain();
    const proposal = fixtureProposal();
    writeEngineProposal(proposal, kc);

    const data = await gatherPanelData(dataRoot, NOW, "business", kc);
    expect(data.engineProposals).toBeDefined();
    expect(data.engineProposals).toHaveLength(1);
    const card = data.engineProposals![0];
    expect(card.tampered).toBe(false);
    expect(card.id).toBe(proposal.id);
    expect(card.intent).toBe(proposal.intent);
    expect(card.diffSha256).toBe(proposal.diffSha256);
    expect(card.diff).toBe(proposal.diff);
    expect(card.evidence).toEqual(proposal.evidence);
  });

  it("surfaces a tampered stored proposal as tampered:true with no actionable fields", async () => {
    const dataRoot = makeScratch();
    const kc = new InMemoryKeychain();
    const proposal = fixtureProposal({ id: "engine-fix-tampered" });
    const path = writeEngineProposal(proposal, kc);

    // Flip one byte of the stored diffSha256 — mirrors selfrepair-proposal.test.ts's tamper.
    const onDisk = JSON.parse(readFileSync(path, "utf8"));
    onDisk.diffSha256 = "f".repeat(64);
    writeFileSync(path, JSON.stringify(onDisk));

    const data = await gatherPanelData(dataRoot, NOW, "business", kc);
    expect(data.engineProposals).toHaveLength(1);
    const card = data.engineProposals![0];
    expect(card.tampered).toBe(true);
    expect(card.id).toBe("engine-fix-tampered");
    expect(card.diffSha256).toBeUndefined();
    expect(card.diff).toBeUndefined();
    expect(card.evidence).toBeUndefined();
  });

  it("includes a candidateUrl only for the proposal named by a live candidate.pid.json", async () => {
    const dataRoot = makeScratch();
    const kc = new InMemoryKeychain();
    writeEngineProposal(fixtureProposal({ id: "engine-fix-a" }), kc);
    writeEngineProposal(fixtureProposal({ id: "engine-fix-b" }), kc);
    writeFileSync(candidatePidPath(), JSON.stringify({ pid: 12345, proposalId: "engine-fix-b", port: 7778 }));

    const data = await gatherPanelData(dataRoot, NOW, "business", kc);
    const a = data.engineProposals!.find((p) => p.id === "engine-fix-a")!;
    const b = data.engineProposals!.find((p) => p.id === "engine-fix-b")!;
    expect(a.candidateUrl).toBeUndefined();
    expect(b.candidateUrl).toBeDefined();
    expect(b.candidateUrl).toContain("127.0.0.1:7778");
  });

  it("returns an empty array when the engine-proposals dir does not exist (no keychain touched)", async () => {
    const dataRoot = makeScratch();
    const data = await gatherPanelData(dataRoot, NOW, "business", new InMemoryKeychain());
    expect(data.engineProposals).toEqual([]);
    expect(engineProposalsDir()).not.toContain(dataRoot); // sanity: it's control-home scoped, not data-root scoped
  });
});

describe("renderCockpitNode — proposal-inbox with an engine proposal", () => {
  const proposal = fixtureProposal();

  it("renders intent, the engine class chip, four evidence chips, a collapsed diff, and a hash-pinned Approve button", () => {
    const data: PanelData = {
      ...basePanelData,
      engineProposals: [{
        id: proposal.id, tampered: false, intent: proposal.intent, diff: proposal.diff,
        diffSha256: proposal.diffSha256, evidence: proposal.evidence, disposition: "open",
      }],
    };
    const html = renderCockpitNode({ type: "proposal-inbox" }, data);

    expect(html).toContain("the killswitch button does nothing");
    expect(html).toContain('class="tag engine"');
    expect(html).toContain("build");
    expect(html).toContain("red-proof");
    expect(html).toContain("no-new-red");
    expect(html).toContain("tamper");
    expect(html).toContain("<details>");
    expect(html).toContain("diff --git a/engine/src/kernel/panel/render-live.ts");
    expect(html).toContain(`data-action="approve-proposal"`);
    expect(html).toContain(`data-diff-sha="${proposal.diffSha256}"`);
  });

  it("renders a Try-it link only when candidateUrl is set", () => {
    const withCandidate: PanelData = {
      ...basePanelData,
      engineProposals: [{
        id: proposal.id, tampered: false, intent: proposal.intent, diff: proposal.diff,
        diffSha256: proposal.diffSha256, evidence: proposal.evidence, disposition: "open",
        candidateUrl: "http://127.0.0.1:7778/?token=abc123",
      }],
    };
    const withoutCandidate: PanelData = {
      ...basePanelData,
      engineProposals: [{
        id: proposal.id, tampered: false, intent: proposal.intent, diff: proposal.diff,
        diffSha256: proposal.diffSha256, evidence: proposal.evidence, disposition: "open",
      }],
    };
    expect(renderCockpitNode({ type: "proposal-inbox" }, withCandidate)).toContain("http://127.0.0.1:7778/?token=abc123");
    expect(renderCockpitNode({ type: "proposal-inbox" }, withoutCandidate)).not.toContain("Try it");
  });

  it("renders a tampered card as unverifiable, with no Approve button and no diff-sha", () => {
    const data: PanelData = {
      ...basePanelData,
      engineProposals: [{ id: "engine-fix-tampered", tampered: true }],
    };
    const html = renderCockpitNode({ type: "proposal-inbox" }, data);
    expect(html).toContain("engine-fix-tampered");
    expect(html).toMatch(/tamper/i);
    expect(html).not.toContain("data-diff-sha");
    expect(html).not.toContain(`data-action="approve-proposal"`);
  });

  it("does not throw when engineProposals is absent (back-compat with existing PanelData fixtures)", () => {
    expect(() => renderCockpitNode({ type: "proposal-inbox" }, basePanelData as PanelData)).not.toThrow();
  });
});

describe("runPanelAction — approve-proposal routes engine-* ids to applyEngineProposal", () => {
  const realm = "business" as const;
  const repoRoot = "/tmp/fake-repo-does-not-need-to-exist";
  const baselinePath = "/tmp/fake-baseline.json";
  const llm = new FakeAdapter("10");
  const auditorLlm = new FakeAdapter('{"verdict":"PASS"}');

  it("calls the injected applyEngineProposalFn (never applySkill's control/proposal.ts store) and ledgers the outcome", async () => {
    const dataRoot = makeScratch();
    const calls: unknown[] = [];
    const applyEngineProposalFn = async (a: unknown) => {
      calls.push(a);
      return { applied: true, reason: "merged (fake)", mergeSha: "deadbeef" };
    };

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "approve-proposal",
      args: { id: "engine-fix-x", diffSha256: "cafe".repeat(16) },
      now: NOW, llm, auditorLlm,
      applyEngineProposalFn,
    } as never);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      repoRoot, dataRoot, proposalId: "engine-fix-x", diffSha256: "cafe".repeat(16), now: NOW,
    });
    expect(res.ok).toBe(true);
    expect(res.detail).toBe("merged (fake)");

    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "approve-proposal:engine-fix-x");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  it("refuses without calling applyEngineProposalFn when args.diffSha256 is missing", async () => {
    const dataRoot = makeScratch();
    const calls: unknown[] = [];
    const applyEngineProposalFn = async (a: unknown) => { calls.push(a); return { applied: true, reason: "should not run" }; };

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "approve-proposal",
      args: { id: "engine-fix-x" },
      now: NOW, llm, auditorLlm,
      applyEngineProposalFn,
    } as never);

    expect(calls).toHaveLength(0);
    expect(res.ok).toBe(false);
    expect(res.detail).toMatch(/diffSha256/);
  });
});
