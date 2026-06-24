import { describe, it, expect } from "vitest";
import { classifyDegraded } from "../src/kernel/control/degraded.js";
import { BudgetExceededError } from "../src/kernel/control/budget.js";
import { KillswitchEngagedError } from "../src/kernel/control/killswitch.js";

describe("BC11 degraded-mode classification", () => {
  it("killswitch always refuses", () => {
    const d = classifyDegraded(new KillswitchEngagedError("stop"), "AUTO");
    expect(d.mode).toBe("refuse");
    expect(d.autonomyEscalation).toBe(false);
  });

  it("budget cap: AUTO queues, GATED defers", () => {
    expect(classifyDegraded(new BudgetExceededError("cap"), "AUTO").mode).toBe("queue-retry");
    expect(classifyDegraded(new BudgetExceededError("cap"), "GATED").mode).toBe("defer");
  });

  it("generic provider failure: AUTO queues, GATED defers, never escalates", () => {
    const a = classifyDegraded(new Error("ECONNRESET"), "AUTO");
    const g = classifyDegraded(new Error("429"), "GATED");
    expect(a.mode).toBe("queue-retry");
    expect(g.mode).toBe("defer");
    expect(a.autonomyEscalation).toBe(false);
    expect(g.autonomyEscalation).toBe(false);
  });
});
