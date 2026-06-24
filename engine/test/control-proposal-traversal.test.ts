import { describe, it, expect } from "vitest";
import { proposalPath } from "../src/kernel/control/proposal.js";

describe("proposalPath traversal guard", () => {
  it("rejects a traversal id", () => {
    expect(() => proposalPath("/tmp/x", "../../control/config")).toThrow(/invalid proposal id/);
  });
  it("rejects a dotted id", () => {
    expect(() => proposalPath("/tmp/x", "..")).toThrow(/invalid proposal id/);
  });
  it("accepts the real deterministic ids", () => {
    expect(proposalPath("/tmp/x", "panel-layout")).toContain("panel-layout.json");
    expect(proposalPath("/tmp/x", "skill-standup-brief")).toContain("skill-standup-brief.json");
  });
});
