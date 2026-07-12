// engine/src/kernel/observe/miner.ts
// Deterministic, zero-model-call extraction over Claude Code session
// transcripts (~/.claude/projects/<subdir>/<sessionId>.jsonl). Reads a
// rolling time window, groups sessions into per-project digests. No fs
// writes here; no path is ever built from record *content* (sessionId is
// data, never a path segment) — only readdirSync-obtained names are used.
// Secret floor applied at extraction: any candidate string (title, branch,
// commit subject) that trips containsSecret is dropped before it enters
// any struct returned from this module.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { containsSecret } from "../memory/gate.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface ObservedSession {
  sessionId: string;
  title: string | null;
  cwd: string | null;
  gitBranch: string | null;
  start: string;
  end: string;
  userPrompts: number;
}

export interface ProjectCommits {
  cwd: string;
  subjects: string[];
}

export interface ProjectDigest {
  cwd: string;
  branches: string[];
  titles: string[];
  sessions: number;
  userPrompts: number;
  start: string;
  end: string;
  commits: string[];
}

// ── Raw record shapes (only the envelope fields this module reads) ─────────

interface RawRecord {
  type?: string;
  aiTitle?: string;
  sessionId?: string;
  cwd?: string;
  gitBranch?: string;
  timestamp?: string;
}

// ── mineTranscriptDir ────────────────────────────────────────────────────────

export function mineTranscriptDir(
  sourceDir: string,
  windowStartIso: string,
  windowEndIso: string,
): ObservedSession[] {
  const windowStart = Date.parse(windowStartIso);
  const windowEnd = Date.parse(windowEndIso);
  const sessions: ObservedSession[] = [];

  for (const subdir of listDirs(sourceDir)) {
    const subdirPath = join(sourceDir, subdir);
    for (const file of listJsonlFiles(subdirPath)) {
      const filePath = join(subdirPath, file);
      if (statSync(filePath).mtimeMs < windowStart) continue;
      const session = parseSessionFile(filePath, windowStart, windowEnd);
      if (session) sessions.push(session);
    }
  }

  return sessions;
}

function listDirs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
}

function listJsonlFiles(dir: string): string[] {
  return readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
}

// ── parseSessionFile ─────────────────────────────────────────────────────────

function parseSessionFile(filePath: string, windowStart: number, windowEnd: number): ObservedSession | null {
  const records = parseLines(filePath);
  const fallbackId = basename(filePath).replace(/\.jsonl$/, "");
  const inWindow = records.filter((r) => isInWindowActivity(r, windowStart, windowEnd));
  if (inWindow.length === 0) return null;

  const sessionId = inWindow[0].sessionId ?? fallbackId;
  const title = extractTitle(records);
  const { cwd, gitBranch } = extractCwdBranch(inWindow);
  const { start, end } = extractTimespan(inWindow);
  const userPrompts = inWindow.filter((r) => r.type === "user").length;

  return { sessionId, title, cwd, gitBranch, start, end, userPrompts };
}

function parseLines(filePath: string): RawRecord[] {
  const lines = readFileSync(filePath, "utf8").split("\n");
  const records: RawRecord[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line) as RawRecord);
    } catch {
      continue;
    }
  }
  return records;
}

function isInWindowActivity(r: RawRecord, windowStart: number, windowEnd: number): boolean {
  if (r.type !== "user" && r.type !== "assistant") return false;
  if (!r.timestamp) return false;
  const ts = Date.parse(r.timestamp);
  return ts >= windowStart && ts <= windowEnd;
}

function extractTitle(records: RawRecord[]): string | null {
  const titles = records.filter((r) => r.type === "ai-title" && typeof r.aiTitle === "string");
  if (titles.length === 0) return null;
  const last = titles[titles.length - 1].aiTitle as string;
  return containsSecret(last) ? null : last;
}

function extractCwdBranch(inWindow: RawRecord[]): { cwd: string | null; gitBranch: string | null } {
  const withCwd = inWindow.find((r) => typeof r.cwd === "string");
  const withBranch = inWindow.find((r) => typeof r.gitBranch === "string");
  const cwd = withCwd?.cwd ?? null;
  const branch = withBranch?.gitBranch ?? null;
  return { cwd, gitBranch: branch !== null && containsSecret(branch) ? null : branch };
}

function extractTimespan(inWindow: RawRecord[]): { start: string; end: string } {
  const times = inWindow.map((r) => Date.parse(r.timestamp as string));
  const start = new Date(Math.min(...times)).toISOString();
  const end = new Date(Math.max(...times)).toISOString();
  return { start, end };
}

// ── summarizeByProject ───────────────────────────────────────────────────────

export function summarizeByProject(sessions: ObservedSession[], commits: ProjectCommits[]): ProjectDigest[] {
  const byCwd = new Map<string, ObservedSession[]>();
  for (const s of sessions) {
    if (!s.cwd) continue;
    const existing = byCwd.get(s.cwd) ?? [];
    byCwd.set(s.cwd, [...existing, s]);
  }

  return [...byCwd.entries()].map(([cwd, group]) => buildDigest(cwd, group, commits));
}

function buildDigest(cwd: string, group: ObservedSession[], commits: ProjectCommits[]): ProjectDigest {
  const branches = dedupeInOrder(group.map((s) => s.gitBranch).filter((b): b is string => b !== null));
  const titles = dedupeInOrder(group.map((s) => s.title).filter((t): t is string => t !== null));
  const starts = group.map((s) => Date.parse(s.start));
  const ends = group.map((s) => Date.parse(s.end));
  const rawCommits = commits.find((c) => c.cwd === cwd)?.subjects ?? [];

  return {
    cwd,
    branches,
    titles,
    sessions: group.length,
    userPrompts: group.reduce((sum, s) => sum + s.userPrompts, 0),
    start: new Date(Math.min(...starts)).toISOString(),
    end: new Date(Math.max(...ends)).toISOString(),
    commits: rawCommits.filter((c) => !containsSecret(c)),
  };
}

function dedupeInOrder(values: string[]): string[] {
  return [...new Set(values)];
}

// ── renderDigestBody ─────────────────────────────────────────────────────────

export function renderDigestBody(d: ProjectDigest): string {
  const branchLabel = d.branches.length > 0 ? ` [${d.branches.join(", ")}]` : "";
  const sessionWord = d.sessions === 1 ? "session" : "sessions";
  const promptWord = d.userPrompts === 1 ? "prompt" : "prompts";
  const startTime = d.start.slice(11, 16);
  const endTime = d.end.slice(11, 16);
  const workedOn = d.titles.length > 0 ? ` Worked on: ${d.titles.join("; ")}.` : "";
  const commitsPart = d.commits.length > 0 ? ` Commits: ${d.commits.join("; ")}` : "";

  return (
    `Observed (Claude Code) — ${d.cwd}${branchLabel}: ${d.sessions} ${sessionWord}, ` +
    `${d.userPrompts} ${promptWord}, ${startTime}–${endTime} UTC.${workedOn}${commitsPart}`
  );
}
