import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { CompleteRequest } from "../src/kernel/model/port.js";
import { runTask } from "../src/kernel/loop.js";

describe("runTask", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-")); initData(dataRoot); });

  it("gathers L0 into the system prompt and returns model output", async () => {
    let capturedSystem = "";
    const spy = new FakeAdapter("done");
    const wrapped = { complete: async (r: CompleteRequest) => { capturedSystem = r.system; return spy.complete(r); } };
    const res = await runTask({ task: "say hi", realm: "business", dataRoot, llm: wrapped });
    expect(res.output).toBe("done");
    expect(capturedSystem).toContain("Janus");          // identity present
    expect(capturedSystem).toContain("NON-NEGOTIABLE"); // constitution present
    expect(capturedSystem).toContain("business");        // realm present
  });
});
