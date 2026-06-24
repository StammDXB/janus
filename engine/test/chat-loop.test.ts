// engine/test/chat-loop.test.ts
// Tests for dispatchChatLine — covers every branch of the REPL dispatch
// without touching real stdin/stdout.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { ChatSession } from "../src/kernel/chat.js";
import { dispatchChatLine } from "../src/cli/janus.js";
import type { LLMPort } from "../src/kernel/model/port.js";
import { PersonalRealmCloudWallError } from "../src/kernel/model/realm-guard.js";

const NOW = "2026-06-22T12:00:00Z";

function makeEnv() {
  const dataRoot = mkdtempSync(join(tmpdir(), "janus-loop-"));
  initData(dataRoot);
  const llm: LLMPort = new FakeAdapter("fake-reply");
  const session = new ChatSession({ dataRoot, realm: "business", llm });
  const output: string[] = [];
  const write = (msg: string): void => { output.push(msg); };
  return { dataRoot, llm, session, output, write };
}

describe("dispatchChatLine — empty input", () => {
  it("returns continue without calling the LLM", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const completeSpy = vi.spyOn(session, "send");
    const result = await dispatchChatLine("", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(completeSpy).not.toHaveBeenCalled();
    expect(output).toHaveLength(0);
  });
});

describe("dispatchChatLine — /exit", () => {
  it("returns exit and writes Goodbye", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const result = await dispatchChatLine("/exit", session, dataRoot, llm, write);
    expect(result.action).toBe("exit");
    expect(output).toContain("Goodbye.");
  });
});

describe("dispatchChatLine — /help", () => {
  it("returns continue and outputs command list", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const result = await dispatchChatLine("/help", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(output[0]).toContain("/realm");
    expect(output[0]).toContain("/remember");
    expect(output[0]).toContain("/exit");
  });
});

describe("dispatchChatLine — /realm", () => {
  it("switches realm and returns continue", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    expect(session.getRealm()).toBe("business");
    const result = await dispatchChatLine("/realm personal", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(session.getRealm()).toBe("personal");
    expect(output[0]).toContain("personal");
  });

  it("rejects 'shared' with friendly message", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const result = await dispatchChatLine("/realm shared", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(output[0]).toContain("memory-storage scope only");
  });

  it("rejects unknown realm with error message", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const result = await dispatchChatLine("/realm invalid_realm", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(output[0]).toMatch(/error/i);
  });
});

describe("dispatchChatLine — unknown slash command", () => {
  it("does NOT forward unknown /command to the LLM", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const sendSpy = vi.spyOn(session, "send");
    const result = await dispatchChatLine("/unknowncmd", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(sendSpy).not.toHaveBeenCalled();
    expect(output[0]).toContain("unknown command");
    expect(output[0]).toContain("/unknowncmd");
    expect(output[0]).toContain("/help");
  });

  it("bare /realm with no arg is treated as unknown command", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const sendSpy = vi.spyOn(session, "send");
    const result = await dispatchChatLine("/realm", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    // No realm switch should occur
    expect(session.getRealm()).toBe("business");
    expect(sendSpy).not.toHaveBeenCalled();
    expect(output[0]).toContain("unknown command");
  });
});

describe("dispatchChatLine — regular message", () => {
  it("calls session.send and returns continue", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const result = await dispatchChatLine("hello world", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(output[0]).toContain("fake-reply");
  });

  it("catches session.send() errors and continues (loop survives a throw)", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    vi.spyOn(session, "send").mockRejectedValueOnce(new Error("network failure"));
    const result = await dispatchChatLine("trigger error", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(output[0]).toContain("error");
    expect(output[0]).toContain("network failure");
  });

  it("routes PersonalRealmCloudWallError through formatCliError (cloud-wall guidance shown)", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    vi.spyOn(session, "send").mockRejectedValueOnce(new PersonalRealmCloudWallError());
    const result = await dispatchChatLine("hello", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(output[0]).toContain("cloud-walled");
    expect(output[0]).toContain("storage and recall still work offline");
  });
});

describe("dispatchChatLine — /reindex", () => {
  it("runs reindex and returns continue", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const result = await dispatchChatLine("/reindex", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
    expect(output[0]).toContain("reindex");
  });
});

// ── P2b-T9: /capabilities command ───────────────────────────────────────────

describe("dispatchChatLine — /capabilities", () => {
  it("returns continue", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    const result = await dispatchChatLine("/capabilities", session, dataRoot, llm, write);
    expect(result.action).toBe("continue");
  });

  it("output lists a known V1 tool name (reminders.create)", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    await dispatchChatLine("/capabilities", session, dataRoot, llm, write);
    const combined = output.join("\n");
    expect(combined).toContain("reminders.create");
  });

  it("output includes 'integrations' hint", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    await dispatchChatLine("/capabilities", session, dataRoot, llm, write);
    const combined = output.join("\n");
    expect(combined.toLowerCase()).toContain("integrations");
  });

  it("/help output now contains /capabilities", async () => {
    const { dataRoot, llm, session, output, write } = makeEnv();
    await dispatchChatLine("/help", session, dataRoot, llm, write);
    expect(output[0]).toContain("/capabilities");
  });
});
