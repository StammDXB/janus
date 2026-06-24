import { describe, it, expect } from "vitest";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { makeRouter } from "../src/kernel/model/router.js";
import { ClaudeAdapter } from "../src/kernel/model/adapters/claude.js";

describe("model seam", () => {
  it("FakeAdapter returns a deterministic completion", async () => {
    const a = new FakeAdapter("pong");
    const r = await a.complete({ system: "s", messages: [{ role: "user", content: "ping" }] });
    expect(r.text).toBe("pong");
    expect(r.model).toBe("fake");
  });

  it("router prefers local only when privacyLocalOnly and local exists", async () => {
    const claude = new FakeAdapter("from-claude", "claude-stub");
    const local = new FakeAdapter("from-local", "local-stub");
    const router = makeRouter({ claude, local });
    const a = await router.complete({ system: "", messages: [{ role: "user", content: "x" }], caps: { privacyLocalOnly: true } });
    const b = await router.complete({ system: "", messages: [{ role: "user", content: "x" }] });
    expect(a.model).toBe("local-stub");
    expect(b.model).toBe("claude-stub");
  });

  it("ClaudeAdapter constructs and exposes complete()", () => {
    const a = new ClaudeAdapter();
    expect(typeof a.complete).toBe("function");
  });
});
