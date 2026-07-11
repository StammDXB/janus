import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";

vi.mock("../src/kernel/eval/runner.js", { spy: true });

import * as runner from "../src/kernel/eval/runner.js";
import { gatherPanelData, resetCoverageCache } from "../src/kernel/panel/data.js";

describe("gatherPanelData coverage cache", () => {
  it("memoizes the eval suite run across calls when the baseline file is unchanged", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-paneldata-cache-"));
    try {
      initData(d);
      const now = "2026-06-23T12:00:00Z";
      resetCoverageCache();
      await gatherPanelData(d, now);
      await gatherPanelData(d, now);
      expect(vi.mocked(runner.runEvalSuite)).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
