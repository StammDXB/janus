// engine/test/cli-outbox-outcome.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { draftToOutbox } from "../src/kernel/control/outbox.js";
import { recordPrepared } from "../src/kernel/anticipation/events.js";

const NOW = "2026-07-12T04:00:00.000Z";

async function run(args: string[]): Promise<string> {
  const out: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => { out.push(String(m)); });
  try {
    await buildProgram().parseAsync(["node", "janus", ...args]);
  } finally {
    spy.mockRestore();
  }
  return out.join("\n");
}

describe("outbox approve closes the outcome loop", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-outbox-outcome-")); });

  it("records an anticipation-outcome event for an anticipated draft", async () => {
    const item = draftToOutbox(dataRoot, "business", { kind: "doc", title: "Memo", body: "b" }, NOW);
    recordPrepared(dataRoot, { predictionId: "pred-abc12345", realm: "business", outboxId: item.id }, NOW);

    await run(["outbox", "approve", item.id, "--realm", "business", "--data", dataRoot]);

    const outcome = readLedger().filter((e) => e.type === "anticipation-outcome").at(-1);
    expect(outcome).toBeDefined();
    expect(outcome!.payload).toMatchObject({
      predictionId: "pred-abc12345",
      realm: "business",
      ready: true,
      verdict: "accepted",
    });
    expect(typeof outcome!.payload?.leadMs).toBe("number");
  });

  it("approving a non-anticipated draft records no outcome and still succeeds", async () => {
    const item = draftToOutbox(dataRoot, "business", { kind: "doc", title: "Plain", body: "b" }, NOW);

    const out = await run(["outbox", "approve", item.id, "--realm", "business", "--data", dataRoot]);

    expect(out).toContain(`approved: ${item.id}`);
    const outcome = readLedger().filter((e) => e.type === "anticipation-outcome").at(-1);
    expect(outcome).toBeUndefined();
  });
});
