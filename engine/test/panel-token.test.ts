// engine/test/panel-token.test.ts
// TDD: stable, persisted panel token so the supervised panel URL survives restarts.
// S3 (control-home migration): the seed lives under JANUS_CONTROL_HOME, independent
// of any dataRoot — resolvePanelToken() takes no arguments.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolvePanelToken } from "../src/kernel/panel/token.js";
import { tokenSecretPath } from "../src/kernel/control/paths.js";

describe("resolvePanelToken", () => {
  it("returns a stable token across calls, seeded under JANUS_CONTROL_HOME", () => {
    const t1 = resolvePanelToken();
    const t2 = resolvePanelToken();
    expect(t1).toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(32);
    expect(tokenSecretPath().startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);
  });

  it("persists the seed file with owner-only (0600) permissions", () => {
    resolvePanelToken();
    const p = tokenSecretPath();
    expect(existsSync(p)).toBe(true);
    expect(statSync(p).mode & 0o777).toBe(0o600);
    expect(readFileSync(p, "utf8").trim().length).toBeGreaterThan(0);
  });
});
