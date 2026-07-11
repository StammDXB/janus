import { describe, it, expect } from "vitest";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { ClaudeAdapter } from "../src/kernel/model/adapters/claude.js";

describe("model seam", () => {
  it("FakeAdapter returns a deterministic completion", async () => {
    const a = new FakeAdapter("pong");
    const r = await a.complete({ system: "s", messages: [{ role: "user", content: "ping" }], task: "chat" });
    expect(r.text).toBe("pong");
    expect(r.model).toBe("fake");
  });

  it("FakeAdapter captures the task class on the request", async () => {
    const a = new FakeAdapter("pong", "fake-stub");
    await a.complete({ system: "", messages: [{ role: "user", content: "x" }], task: "predict" });
    expect(a.lastRequest?.task).toBe("predict");
  });

  it("ClaudeAdapter constructs and exposes complete()", () => {
    const a = new ClaudeAdapter();
    expect(typeof a.complete).toBe("function");
  });
});
