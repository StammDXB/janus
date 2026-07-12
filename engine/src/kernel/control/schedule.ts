import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Realm } from "../realm.js";

export type JobKind = "reflect-reindex" | "observe" | "anticipate";
const JOB_KINDS: readonly JobKind[] = ["reflect-reindex", "observe", "anticipate"];
export type JobActionClass = "AUTO" | "GATED";

// A self-scheduled recurring job, stored as files-as-truth. Wave 3B is AUTO-class only.
export interface ScheduledJob {
  id: string;
  kind: JobKind;
  realm: Realm;            // which realm's memory the job consolidates
  cadence: string;         // human label, e.g. "nightly@03:00"
  hour: number;            // 0-23 (launchd StartCalendarInterval)
  minute: number;          // 0-59
  actionClass: JobActionClass;
  createdAt: string;
  lastRunAt?: string;
  params?: { sourceDir?: string };
}

const ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

export class GatedJobError extends Error {
  constructor(id: string) {
    super(`refusing to AUTO-register a GATED-payload job: ${id}`);
    this.name = "GatedJobError";
  }
}

export function scheduleDir(dataRoot: string): string {
  return join(dataRoot, "control", "schedule");
}

export function jobPath(dataRoot: string, id: string): string {
  if (!ID_RE.test(id)) throw new Error(`invalid job id: ${id}`);
  return join(scheduleDir(dataRoot), `${id}.json`);
}

export function registerJob(dataRoot: string, job: ScheduledJob): ScheduledJob {
  if (job.actionClass !== "AUTO") throw new GatedJobError(job.id);
  if (!Number.isInteger(job.hour) || job.hour < 0 || job.hour > 23) throw new Error(`invalid hour: ${job.hour}`);
  if (!Number.isInteger(job.minute) || job.minute < 0 || job.minute > 59) throw new Error(`invalid minute: ${job.minute}`);
  if (!JOB_KINDS.includes(job.kind)) throw new Error(`invalid job kind: ${job.kind}`);
  if (job.kind === "anticipate" && job.realm !== "business") {
    throw new Error(`anticipate jobs are business-only, got "${job.realm}"`);
  }
  mkdirSync(scheduleDir(dataRoot), { recursive: true });
  writeFileSync(jobPath(dataRoot, job.id), JSON.stringify(job, null, 2) + "\n", "utf8");
  return job;
}

export function readJob(dataRoot: string, id: string): ScheduledJob {
  return JSON.parse(readFileSync(jobPath(dataRoot, id), "utf8")) as ScheduledJob;
}

export function listJobs(dataRoot: string): ScheduledJob[] {
  let files: string[];
  try { files = readdirSync(scheduleDir(dataRoot)).filter((f) => f.endsWith(".json")); }
  catch { return []; }
  return files.map((f) => JSON.parse(readFileSync(join(scheduleDir(dataRoot), f), "utf8")) as ScheduledJob);
}

export function deleteJob(dataRoot: string, id: string): void {
  const p = jobPath(dataRoot, id);
  if (existsSync(p)) rmSync(p);
}

export function markJobRun(dataRoot: string, id: string, now: string): ScheduledJob {
  const existing = readJob(dataRoot, id);
  const updated: ScheduledJob = { ...existing, lastRunAt: now };
  writeFileSync(jobPath(dataRoot, id), JSON.stringify(updated, null, 2) + "\n", "utf8");
  return updated;
}
