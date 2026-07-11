import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";

describe("Wave 3A init seeding", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-w3a-init-")); });

  it("seeds the outbox realm dirs", () => {
    initData(dataRoot);
    for (const d of ["outbox/business", "outbox/personal"]) {
      expect(existsSync(join(dataRoot, d)), d).toBe(true);
    }
  });

  it("does NOT scaffold vestigial credentials dirs under the agent-writable data root (credentials live in the control home)", () => {
    initData(dataRoot);
    for (const d of ["control/credentials/business", "control/credentials/personal", "control/credentials"]) {
      expect(existsSync(join(dataRoot, d)), d).toBe(false);
    }
  });
});
