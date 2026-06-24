import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  registerJob, readJob, listJobs, deleteJob, markJobRun, jobPath, GatedJobError, type ScheduledJob,
} from "../src/kernel/control/schedule.js";

const NOW = "2026-06-23T10:00:00Z";
function tmp() { return mkdtempSync(join(tmpdir(), "janus-sched-")); }
function job(over: Partial<ScheduledJob> = {}): ScheduledJob {
  return { id: "nightly-reflect", kind: "reflect-reindex", realm: "business",
    cadence: "nightly@03:00", hour: 3, minute: 0, actionClass: "AUTO", createdAt: NOW, ...over };
}

describe("schedule registry", () => {
  it("registers, reads, lists, deletes an AUTO job", () => {
    const d = tmp();
    try {
      registerJob(d, job());
      expect(readJob(d, "nightly-reflect").hour).toBe(3);
      expect(listJobs(d).map((j) => j.id)).toContain("nightly-reflect");
      deleteJob(d, "nightly-reflect");
      expect(listJobs(d)).toEqual([]);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("refuses to register a GATED-payload job", () => {
    const d = tmp();
    try { expect(() => registerJob(d, job({ actionClass: "GATED" }))).toThrow(GatedJobError); }
    finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("markJobRun sets lastRunAt without mutating other fields", () => {
    const d = tmp();
    try {
      registerJob(d, job());
      const updated = markJobRun(d, "nightly-reflect", "2026-06-24T03:00:00Z");
      expect(updated.lastRunAt).toBe("2026-06-24T03:00:00Z");
      expect(updated.hour).toBe(3);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("rejects a path-traversal job id", () => {
    const d = tmp();
    try { expect(() => jobPath(d, "../x")).toThrow(/invalid job id/); }
    finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("rejects hour out of range (99)", () => {
    const d = tmp();
    try { expect(() => registerJob(d, job({ hour: 99 }))).toThrow(/invalid hour/); }
    finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("rejects hour -1", () => {
    const d = tmp();
    try { expect(() => registerJob(d, job({ hour: -1 }))).toThrow(/invalid hour/); }
    finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("rejects NaN hour", () => {
    const d = tmp();
    try { expect(() => registerJob(d, job({ hour: NaN }))).toThrow(/invalid hour/); }
    finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("rejects minute out of range (60)", () => {
    const d = tmp();
    try { expect(() => registerJob(d, job({ minute: 60 }))).toThrow(/invalid minute/); }
    finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("accepts a valid hour:3, minute:0 job", () => {
    const d = tmp();
    try {
      const j = registerJob(d, job({ hour: 3, minute: 0 }));
      expect(j.hour).toBe(3);
      expect(j.minute).toBe(0);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
