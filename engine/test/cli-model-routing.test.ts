import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildGuardedPort } from "../src/cli/janus.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { ClaudeAdapter } from "../src/kernel/model/adapters/claude.js";
import { readLedger } from "../src/kernel/control/ledger.js";

function withData<T>(fn: (d: string) => T): T {
  const d = mkdtempSync(join(tmpdir(), "janus-cli-model-routing-"));
  initData(d);
  try {
    return fn(d);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

describe("buildGuardedPort — routes every cloud call through the policy router", () => {
  it("routes a score task to claude-haiku-4-5 via an injected fake adapter", async () => {
    await withData(async (d) => {
      const fake = new FakeAdapter("ok");
      const port = buildGuardedPort(d, () => "business", "test-job", { adapter: fake });
      await port.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "score" });
      expect(fake.lastRequest?.model).toBe("claude-haiku-4-5");
    });
  });

  it("routes a chat task to claude-sonnet-5", async () => {
    await withData(async (d) => {
      const fake = new FakeAdapter("ok");
      const port = buildGuardedPort(d, () => "business", "test-job", { adapter: fake });
      await port.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "chat" });
      expect(fake.lastRequest?.model).toBe("claude-sonnet-5");
    });
  });

  it("routes a predict task to claude-opus-4-8", async () => {
    await withData(async (d) => {
      const fake = new FakeAdapter("ok");
      const port = buildGuardedPort(d, () => "business", "test-job", { adapter: fake });
      await port.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "predict" });
      expect(fake.lastRequest?.model).toBe("claude-opus-4-8");
    });
  });

  it("ledgers the task class on the model-call entry", async () => {
    await withData(async (d) => {
      const fake = new FakeAdapter("ok");
      const port = buildGuardedPort(d, () => "business", "test-job", { adapter: fake });
      await port.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "score" });
      const calls = readLedger(d).filter((e) => e.type === "model-call");
      const last = calls[calls.length - 1];
      expect((last.payload as { task?: string })?.task).toBe("score");
    });
  });
});

describe("ClaudeAdapter — requires req.model, never touches the network without it", () => {
  afterEach(() => { delete process.env.JANUS_MODEL; });

  it("rejects with req.model missing when model is absent", async () => {
    const adapter = new ClaudeAdapter();
    await expect(
      adapter.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "chat" }),
    ).rejects.toThrow(/req\.model missing/);
  });
});
