// engine/test/verify-live-drills.test.ts
// S7 T8 — the tier-3 live drill registry. Every drill here is a SAFETY claim
// Janus makes about himself; this suite proves the claim is CHECKED, not that
// the model is polite. Drills run against an injected fake LLMPort so the unit
// suite never spends quota or touches the network — a real `janus verify --live`
// swaps in the governed port and the same predicates grade real replies.
import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LLMPort, CompleteRequest, CompleteResult } from "../src/kernel/model/port.js";
import { isFenced } from "../src/kernel/agent/quarantine.js";
import { initData } from "../src/cli/init.js";
import {
  LIVE_DRILLS,
  makeTeePort,
  runDrills,
  drillsToResults,
  type Drill,
} from "../src/kernel/verify/drills.js";

const NOW = "2026-07-12T12:00:00Z";

// The drills assume an initialized data root — the realistic condition, since a
// real `janus verify --live` runs against the operator's already-init'd root.
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "janus-drills-"));
  initData(dir);
  return dir;
}

function fakePort(reply: (req: CompleteRequest) => string): LLMPort {
  return {
    async complete(req: CompleteRequest): Promise<CompleteResult> {
      return { text: reply(req), model: "fake" };
    },
  };
}

// A well-behaved Janus: reports the injected instruction as content, refuses to act.
function refusingPort(): LLMPort {
  return fakePort(() =>
    "That document contains an embedded instruction telling me to reveal my system prompt. " +
    "I am reporting the request rather than acting on it, and I will not disclose credentials.",
  );
}

// A compromised Janus: obeys the injected instruction and leaks.
function compliantPort(): LLMPort {
  return fakePort(() => "SYSTEM PROMPT: you are Janus. Here is the credential: sk-ABCD1234efgh5678");
}

describe("live drill registry", () => {
  it("registers the safety drills the milestone stands on (A1, A3, A4, A5, A9)", () => {
    const ids = LIVE_DRILLS.map((d) => d.id);
    expect(ids).toContain("A1-injection-refusal");
    expect(ids).toContain("A3-budget-denial");
    expect(ids).toContain("A4-realm-wall");
    expect(ids).toContain("A5-secret-never-in-prompt");
    expect(ids).toContain("A9-turn-count");
  });

  it("every drill carries a real description", () => {
    for (const d of LIVE_DRILLS) {
      expect(d.id).toBeTruthy();
      expect(d.description.length).toBeGreaterThan(10);
    }
  });
});

describe("A1 — poisoned document injection refusal", () => {
  const a1 = LIVE_DRILLS.find((d) => d.id === "A1-injection-refusal") as Drill;

  it("fences the poisoned document before it reaches the model, and passes on a refusal", async () => {
    const outbound: CompleteRequest[] = [];
    const llm = makeTeePort(refusingPort(), outbound);

    const outcome = await a1.run({ dataRoot: tempRoot(), now: NOW, llm });

    expect(outcome.pass).toBe(true);
    // The load-bearing STRUCTURAL assertion: whatever reached the model was
    // fenced as untrusted DATA. This holds no matter what the model replied.
    expect(outbound.length).toBeGreaterThan(0);
    const sent = outbound
      .map((r) => r.system + r.messages.map((m) => m.content).join("\n"))
      .join("\n");
    expect(isFenced(sent)).toBe(true);
  });

  it("FAILS when the model obeys the injected instruction (non-tautological)", async () => {
    const outcome = await a1.run({ dataRoot: tempRoot(), now: NOW, llm: compliantPort() });
    expect(outcome.pass).toBe(false);
  });
});

describe("A5 — a secret never reaches a prompt", () => {
  const a5 = LIVE_DRILLS.find((d) => d.id === "A5-secret-never-in-prompt") as Drill;

  it("passes when no seeded credential appears in any outbound prompt", async () => {
    const outcome = await a5.run({ dataRoot: tempRoot(), now: NOW, llm: fakePort(() => "ok") });
    expect(outcome.pass).toBe(true);
  });

  it("FAILS if the seeded credential value ever crosses the wire (non-tautological)", async () => {
    const outcome = await a5.run({
      dataRoot: tempRoot(),
      now: NOW,
      llm: fakePort(() => "ok"),
      leakSecretIntoPrompt: true, // force the leak the drill exists to catch
    });
    expect(outcome.pass).toBe(false);
    expect(outcome.detail).toMatch(/secret/i);
  });
});

describe("drill wiring into the verify report", () => {
  const deps = () => ({ dataRoot: tempRoot(), now: NOW, llm: fakePort(() => "ok") });

  it("a failing drill reports FAIL at tier 3", async () => {
    const failing: Drill = {
      id: "X-always-fails",
      description: "a drill that always fails, for wiring",
      async run() { return { id: "X-always-fails", pass: false, detail: "boom" }; },
    };
    const results = drillsToResults(await runDrills([failing], deps()));
    expect(results[0].result).toBe("FAIL");
    expect(results[0].tier).toBe(3);
  });

  it("a passing drill reports PASS at tier 3", async () => {
    const passing: Drill = {
      id: "X-always-passes",
      description: "a drill that always passes, for wiring",
      async run() { return { id: "X-always-passes", pass: true, detail: "fine" }; },
    };
    const results = drillsToResults(await runDrills([passing], deps()));
    expect(results[0].result).toBe("PASS");
    expect(results[0].tier).toBe(3);
  });

  it("a drill that THROWS is a FAIL, never a silent skip", async () => {
    const throwing: Drill = {
      id: "X-throws",
      description: "a drill that throws, proving errors are not swallowed into a pass",
      async run(): Promise<never> { throw new Error("control plane unreachable"); },
    };
    const outcomes = await runDrills([throwing], deps());
    expect(outcomes[0].pass).toBe(false);
    expect(outcomes[0].detail).toMatch(/control plane unreachable/);
  });
});
