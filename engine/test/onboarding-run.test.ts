import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { writeDial, runOnboarding } from "../src/kernel/onboarding/onboarding.js";
import { readLedger } from "../src/kernel/control/ledger.js";

const NOW = "2026-06-23T10:00:00Z";
const answers = {
  role: "Marketing architect", goals: "Win retainers", communicationStyle: "Direct",
  boundaries: "No em-dashes", doneMeans: "Tests pass", wellDoneMeans: "Verified",
  personaStyle: "crisp", personaRegister: "operator",
};

describe("BC6 onboarding orchestrator + dial", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-onboard-")); initData(dir); });

  it("writeDial seeds PROPOSE/safe defaults", () => {
    const p = writeDial(dir, NOW);
    const dial = JSON.parse(readFileSync(p, "utf8"));
    expect(dial.capabilities["skill-promote-durable"]).toBe("A1");
    expect(dial.capabilities["external-send"]).toBe("A0");
    expect(dial.capabilities["reflect"]).toBe("A3");
  });

  it("runOnboarding writes profile + persona + dial and ledgers the event", () => {
    const res = runOnboarding({ dataRoot: dir, realm: "business", answers, now: NOW });
    expect(existsSync(res.userPath)).toBe(true);
    expect(existsSync(res.personaPath)).toBe(true);
    expect(existsSync(res.dialPath)).toBe(true);
    expect(readLedger(dir).some((e) => e.type === "onboarding")).toBe(true);
  });
});
