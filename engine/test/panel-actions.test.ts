// engine/test/panel-actions.test.ts — TDD: written before panel/actions.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { isPaused } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { runPanelAction } from "../src/kernel/panel/actions.js";

const NOW = "2026-06-24T00:00:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-panel-actions-"));
  initData(d);
  return d;
}

describe("runPanelAction", () => {
  let dataRoot: string;
  const realm = "business" as const;
  // repoRoot and baselinePath are needed for approve-proposal; for other actions we use a fake path.
  const repoRoot = "/tmp/fake-repo-does-not-need-to-exist";
  const baselinePath = "/tmp/fake-baseline.json";
  const llm = new FakeAdapter("10"); // scorer always returns "10"
  const auditorLlm = new FakeAdapter('{"verdict":"PASS"}');

  beforeEach(() => {
    dataRoot = makeScratch();
  });

  // ── pause ─────────────────────────────────────────────────────────────────

  it("pause — flips isPaused true and writes a panel-action ledger entry", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "pause", args: { reason: "test pause" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(isPaused(dataRoot)).toBe(true);
    const ledger = readLedger(dataRoot);
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "pause");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  // ── resume ────────────────────────────────────────────────────────────────

  it("resume — flips isPaused false and ledgers resume", async () => {
    // First pause it
    await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "pause", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(isPaused(dataRoot)).toBe(true);

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "resume", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(isPaused(dataRoot)).toBe(false);
    const ledger = readLedger(dataRoot);
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "resume");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  // ── reflect ───────────────────────────────────────────────────────────────

  it("reflect — completes ok and writes a panel-action ledger entry", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reflect", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    const ledger = readLedger(dataRoot);
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "reflect");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("AUTO");
  });

  // ── reindex ───────────────────────────────────────────────────────────────

  it("reindex — completes ok and writes a panel-action ledger entry", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reindex", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    const ledger = readLedger(dataRoot);
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "reindex");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("AUTO");
  });

  // ── unknown ───────────────────────────────────────────────────────────────

  it("unknown action — returns {ok:false} without throwing", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "no-such-action", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toContain("no-such-action");
  });

  // ── approve-proposal (non-existent id) ───────────────────────────────────

  it("approve-proposal with non-existent id — returns {ok:false} not a crash", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "approve-proposal", args: { id: "does-not-exist" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toBeDefined();
  });
});
