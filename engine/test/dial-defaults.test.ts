// engine/test/dial-defaults.test.ts
// P3: the declared autonomy dial reflects the operator-chosen posture —
// routine self-build AUTO; irreversible/wallet/privacy classes gated.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { writeDial, dialPath } from "../src/kernel/onboarding/dial.js";

function readDial(): Record<string, string> {
  const d = mkdtempSync(join(tmpdir(), "janus-dial-"));
  writeDial(d, "2026-06-26T00:00:00Z");
  return JSON.parse(readFileSync(dialPath(d), "utf8")).capabilities;
}

describe("autonomy dial defaults", () => {
  it("runs routine self-build automatically", () => {
    const caps = readDial();
    expect(caps["skill-author-ephemeral"]).toBe("A3"); // AUTO
    expect(caps["reflect"]).toBe("A3");
    expect(caps["reindex"]).toBe("A3");
  });

  it("gates the irreversible / wallet / privacy classes", () => {
    const caps = readDial();
    for (const cap of ["external-send", "spend", "data-delete", "cross-realm", "constitution-amend"]) {
      expect(caps[cap]).toBe("A0");
    }
  });
});
