import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { loadConstitution } from "../src/config/load-constitution.js";

describe("loadConstitution", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-")); initData(dataRoot); });

  it("loads the three L0 documents", () => {
    const c = loadConstitution(dataRoot);
    expect(c.constitution).toContain("NON-NEGOTIABLE");
    expect(c.identity).toContain("Janus");
    expect(c.values).toContain("Discipline");
    expect(c.operatingRules).toContain("Operating Rules");
  });

  it("throws a clear error when a file is missing", () => {
    const empty = mkdtempSync(join(tmpdir(), "janus-empty-"));
    expect(() => loadConstitution(empty)).toThrowError(/constitution\.md/);
  });
});
