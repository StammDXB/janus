import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { runAnticipateJob } from "../src/kernel/anticipation/anticipate-job.js";
import { activeThreadId, readThread } from "../src/kernel/chat-store.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import type { LLMPort } from "../src/kernel/model/port.js";

const NOW = "2026-07-12T09:00:00.000Z";
const REALM = "business" as const;

// Sequence adapter: each call returns the next reply in order (same pattern
// as engine/test/usermodel-anticipate.test.ts's local SeqAdapter).
class SeqAdapter implements LLMPort {
  private i = 0;
  constructor(private readonly replies: string[]) {}
  async complete(_req: unknown): Promise<{ text: string; model: string }> {
    const text = this.replies[Math.min(this.i++, this.replies.length - 1)];
    return { text, model: "fake" };
  }
}

let dataRoot: string;

beforeEach(() => {
  dataRoot = mkdtempSync(join(tmpdir(), "janus-anticipate-job-"));
  initData(dataRoot);
});

describe("runAnticipateJob", () => {
  it("posts the brief as the FIRST message of a fresh thread when needs exist", async () => {
    const llm = new SeqAdapter([
      "[]", // updateUserModel additions
      JSON.stringify([{ need: "Draft the Nara reopening memo", kind: "doc", confidence: 0.9, rationale: "r" }]), // predictNeeds
      "Memo body...", // prepareDeliverable
    ]);

    const res = await runAnticipateJob({ llm, dataRoot, realm: REALM, now: NOW });

    expect(res.briefPosted).toBe(true);
    const threadId = activeThreadId(dataRoot, REALM)!;
    expect(threadId).toBeTruthy();
    const msgs = readThread(dataRoot, REALM, threadId);
    expect(msgs[0].role).toBe("assistant"); // Janus speaks FIRST
    expect(msgs[0].content).toContain("Draft the Nara reopening memo");
    expect(readLedger().some((e) => e.type === "brief-posted")).toBe(true);
  });

  it("quiet day: no needs → empty brief → silent to the owner, never silent to the ledger", async () => {
    const quietLlm = new SeqAdapter(["[]", "[]"]);
    const freshRoot = mkdtempSync(join(tmpdir(), "janus-anticipate-job-quiet-"));
    initData(freshRoot);

    const quiet = await runAnticipateJob({ llm: quietLlm, dataRoot: freshRoot, realm: REALM, now: NOW });

    expect(quiet.briefPosted).toBe(false);
    expect(quiet.skipReason).toBe("empty-brief");
    expect(activeThreadId(freshRoot, REALM)).toBeNull();
    expect(readLedger().some((e) => e.type === "brief-skipped")).toBe(true);
  });

  it("refuses a personal-realm anticipate job (business-only wave)", async () => {
    const llm = new SeqAdapter(["[]", "[]"]);
    await expect(
      runAnticipateJob({ llm, dataRoot, realm: "personal", now: NOW }),
    ).rejects.toThrow(/business/);
  });
});
