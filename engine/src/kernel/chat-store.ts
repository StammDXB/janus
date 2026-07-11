// engine/src/kernel/chat-store.ts
// Pure fs-backed chat thread storage. One JSONL file per thread at
// data/chat/threads/<realm>/<threadId>.jsonl — one JSON object per line.
// No meta line: id and created timestamp both derive from the filename.
//
// `threadPath` is THE chokepoint every thread id must pass through before it
// reaches the filesystem. Any id failing THREAD_ID_RE throws before a path is
// built (path-traversal law; fail closed).
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { Realm } from "./realm.js";

export interface ThreadMessage {
  role: "user" | "assistant";
  content: string;
  ts: string;
}

export interface ThreadSummary {
  id: string;
  created: string;
  preview: string;
  count: number;
}

const THREAD_ID_RE = /^t-\d{8}-\d{6}-[0-9a-f]{4}$/;
const MAX_THREADS = 50;
const THREAD_ID_PATTERN = /^t-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[0-9a-f]{4}$/;

function threadsDir(dataRoot: string, realm: Realm): string {
  return join(dataRoot, "chat", "threads", realm);
}

function activePointerPath(dataRoot: string, realm: Realm): string {
  return join(threadsDir(dataRoot, realm), "active.json");
}

// THE chokepoint — validates before any path is built. Fail closed.
export function threadPath(dataRoot: string, realm: Realm, threadId: string): string {
  if (!THREAD_ID_RE.test(threadId)) {
    throw new Error(`invalid thread id: ${threadId}`);
  }
  return join(threadsDir(dataRoot, realm), `${threadId}.jsonl`);
}

function idToCreated(threadId: string): string {
  const m = THREAD_ID_PATTERN.exec(threadId);
  if (!m) return threadId;
  const [, y, mo, d, h, mi, s] = m;
  return `${y}-${mo}-${d}T${h}:${mi}:${s}Z`;
}

function listThreadFiles(dataRoot: string, realm: Realm): string[] {
  const dir = threadsDir(dataRoot, realm);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(
    (f) => f.endsWith(".jsonl") && THREAD_ID_RE.test(f.slice(0, -".jsonl".length)),
  );
}

interface ThreadFileEntry {
  id: string;
  birthtimeMs: number;
}

// The id's timestamp prefix is second-resolution and caller-supplied — two
// threads minted within the same second (rapid "new chat" clicks, or a fixed
// clock under test) carry no chronological signal in the id string itself.
// The file's actual on-disk birthtime is ground truth for creation order.
function threadFileEntries(dataRoot: string, realm: Realm): ThreadFileEntry[] {
  const dir = threadsDir(dataRoot, realm);
  return listThreadFiles(dataRoot, realm).map((f) => ({
    id: f.slice(0, -".jsonl".length),
    birthtimeMs: statSync(join(dir, f)).birthtimeMs,
  }));
}

export function setActiveThread(dataRoot: string, realm: Realm, threadId: string): void {
  threadPath(dataRoot, realm, threadId); // chokepoint validation — throws on a bad id
  const dir = threadsDir(dataRoot, realm);
  mkdirSync(dir, { recursive: true });
  writeFileSync(activePointerPath(dataRoot, realm), `${JSON.stringify({ threadId })}\n`, "utf8");
}

export function activeThreadId(dataRoot: string, realm: Realm): string | null {
  const path = activePointerPath(dataRoot, realm);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { threadId?: string };
    if (parsed.threadId && THREAD_ID_RE.test(parsed.threadId)) return parsed.threadId;
    return null;
  } catch {
    return null;
  }
}

// Keeps only the newest MAX_THREADS thread files per realm, oldest-by-birthtime first.
export function pruneThreads(dataRoot: string, realm: Realm): void {
  const entries = threadFileEntries(dataRoot, realm).sort((a, b) => a.birthtimeMs - b.birthtimeMs);
  const excess = entries.length - MAX_THREADS;
  if (excess <= 0) return;
  const dir = threadsDir(dataRoot, realm);
  for (const e of entries.slice(0, excess)) {
    rmSync(join(dir, `${e.id}.jsonl`), { force: true });
  }
}

export function createThread(dataRoot: string, realm: Realm, now: string): string {
  const date = now.slice(0, 10).replace(/-/g, "");
  const time = now.slice(11, 19).replace(/:/g, "");
  mkdirSync(threadsDir(dataRoot, realm), { recursive: true });

  // 4 hex chars alone collide too easily when many threads are minted within
  // the same wall-clock second (e.g. rapid "new chat" clicks, or a fixed
  // `now` under test) — retry with a fresh random suffix until the path is
  // actually free, so a collision can never silently overwrite an existing
  // thread file.
  let id: string;
  let path: string;
  do {
    const suffix = randomBytes(2).toString("hex");
    id = `t-${date}-${time}-${suffix}`;
    path = threadPath(dataRoot, realm, id);
  } while (existsSync(path));

  writeFileSync(path, "", "utf8");
  setActiveThread(dataRoot, realm, id);
  pruneThreads(dataRoot, realm);
  return id;
}

export function appendTurn(dataRoot: string, realm: Realm, threadId: string, msg: ThreadMessage): void {
  const path = threadPath(dataRoot, realm, threadId);
  mkdirSync(threadsDir(dataRoot, realm), { recursive: true });
  appendFileSync(path, `${JSON.stringify(msg)}\n`, "utf8");
}

export function readThread(dataRoot: string, realm: Realm, threadId: string): ThreadMessage[] {
  const path = threadPath(dataRoot, realm, threadId);
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, "utf8");
  return raw
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as ThreadMessage);
}

export function listThreads(dataRoot: string, realm: Realm): ThreadSummary[] {
  const entries = threadFileEntries(dataRoot, realm).sort((a, b) => b.birthtimeMs - a.birthtimeMs); // newest first
  return entries.map(({ id }): ThreadSummary => {
    const messages = readThread(dataRoot, realm, id);
    const firstUser = messages.find((m) => m.role === "user");
    return {
      id,
      created: idToCreated(id),
      preview: firstUser ? firstUser.content.slice(0, 80) : "",
      count: messages.length,
    };
  });
}
