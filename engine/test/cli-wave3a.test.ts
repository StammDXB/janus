import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";

describe("Wave 3A init seeding", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-w3a-init-")); });

  it("seeds the outbox + credentials realm dirs", () => {
    initData(dataRoot);
    for (const d of ["outbox/business", "outbox/personal", "control/credentials/business", "control/credentials/personal"]) {
      expect(existsSync(join(dataRoot, d)), d).toBe(true);
    }
  });
});
