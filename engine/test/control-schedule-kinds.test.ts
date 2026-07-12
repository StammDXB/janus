import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerJob, readJob, type ScheduledJob } from "../src/kernel/control/schedule.js";

const NOW = "2026-07-12T04:00:00.000Z";
const base = { cadence: "daily@08:40", hour: 8, minute: 40, actionClass: "AUTO" as const, createdAt: NOW };
let dataRoot: string;
beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-schedkinds-")); });

describe("schedule registry — job kinds", () => {
  it("registers an observe job with params.sourceDir and reads it back", () => {
    const job: ScheduledJob = { ...base, id: "observe-daily", kind: "observe", realm: "business", params: { sourceDir: "/tmp/fixture" } };
    registerJob(dataRoot, job);
    const r = readJob(dataRoot, "observe-daily");
    expect(r.kind).toBe("observe");
    expect(r.params?.sourceDir).toBe("/tmp/fixture");
  });

  it("fails closed on an unknown job kind", () => {
    expect(() => registerJob(dataRoot, { ...base, id: "x", kind: "exfiltrate" as never, realm: "business" }))
      .toThrow(/invalid job kind/);
  });

  it("refuses a personal-realm anticipate job (business-only wave)", () => {
    expect(() => registerJob(dataRoot, { ...base, id: "ant", kind: "anticipate", realm: "personal" }))
      .toThrow(/anticipate .*business/);
  });
});
