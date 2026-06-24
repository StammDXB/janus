// engine/test/memory-gate.test.ts
import { describe, it, expect } from "vitest";
import { gateMemoryWrite, containsSecret } from "../src/kernel/memory/gate.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
const base = { mtype: "semantic" as const, realm: "business" as const };

describe("write-gate", () => {
  it("refuses secrets regardless of importance", async () => {
    const r = await gateMemoryWrite({ ...base, body: "key sk-ABCD1234efgh5678ijkl", provenance: "user" }, new StubScorer(10));
    expect(r.admit).toBe(false); expect(r.reason).toMatch(/secret/i);
  });
  it("admits high-importance agent facts", async () => {
    const r = await gateMemoryWrite({ ...base, body: "Client X renews in Q3", provenance: "agent" }, new StubScorer(7));
    expect(r.admit).toBe(true); expect(r.importance).toBe(7);
  });
  it("rejects low-importance agent noise", async () => {
    const r = await gateMemoryWrite({ ...base, mtype: "episodic", body: "ok thanks", provenance: "agent" }, new StubScorer(2));
    expect(r.admit).toBe(false);
  });
  it("always admits user-asserted non-secret facts", async () => {
    const r = await gateMemoryWrite({ mtype: "semantic", realm: "personal", body: "I prefer mornings", provenance: "user" }, new StubScorer(2));
    expect(r.admit).toBe(true);
  });
  it("containsSecret flags AWS key and PEM header, not normal prose", () => {
    expect(containsSecret("AKIAIOSFODNN7EXAMPLE")).toBe(true);
    expect(containsSecret("-----BEGIN PRIVATE KEY-----")).toBe(true);
    expect(containsSecret("just a normal sentence")).toBe(false);
  });
});
