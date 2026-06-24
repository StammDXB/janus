import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { constitutionIntro } from "../src/kernel/onboarding/intro.js";

describe("BC6 constitution-first intro", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-intro-")); initData(dir); });

  it("states the core non-negotiables in plain language", () => {
    const intro = constitutionIntro(dir);
    expect(intro).toMatch(/realm wall|business.*personal/i);
    expect(intro).toMatch(/immutable|cannot (edit|change)/i);
    expect(intro).toMatch(/killswitch|pause/i);
    expect(intro).toMatch(/draft.*never send|never send/i);
  });
});
