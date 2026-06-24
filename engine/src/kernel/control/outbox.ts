import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Realm, assertNoCrossRealm } from "../realm.js";
import { containsSecret } from "../memory/gate.js";

export type OutboxStatus = "draft" | "approved";

export interface OutboxItem {
  id: string;
  realm: Realm;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  status: OutboxStatus;
}

export function outboxDir(dataRoot: string, realm: Realm): string {
  return join(dataRoot, "outbox", realm);
}

const OUTBOX_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

export function outboxItemPath(dataRoot: string, realm: Realm, id: string): string {
  if (!OUTBOX_ID_RE.test(id)) throw new Error(`invalid outbox id: ${id}`);
  return join(outboxDir(dataRoot, realm), `${id}.json`);
}

function outboxId(now: string, title: string): string {
  const date = now.slice(0, 10);
  const h = createHash("sha256").update(`${now}:${title}`).digest("hex").slice(0, 8);
  return `${date}-${h}`;
}

export function draftToOutbox(
  dataRoot: string,
  realm: Realm,
  args: { kind: string; title: string; body: string },
  now: string,
): OutboxItem {
  if (containsSecret(`${args.title}\n${args.body}`)) {
    throw new Error("secret detected in outbox draft — refusing to write");
  }
  const dir = outboxDir(dataRoot, realm);
  assertNoCrossRealm(dir, realm, dataRoot);
  mkdirSync(dir, { recursive: true });
  const item: OutboxItem = {
    id: outboxId(now, args.title), realm, kind: args.kind, title: args.title,
    body: args.body, createdAt: now, status: "draft",
  };
  writeFileSync(outboxItemPath(dataRoot, realm, item.id), JSON.stringify(item, null, 2) + "\n", "utf8");
  return item;
}

export function readOutboxItem(dataRoot: string, realm: Realm, id: string): OutboxItem {
  return JSON.parse(readFileSync(outboxItemPath(dataRoot, realm, id), "utf8")) as OutboxItem;
}

export function listOutbox(dataRoot: string, realm: Realm): OutboxItem[] {
  const dir = outboxDir(dataRoot, realm);
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".json")); }
  catch { return []; }
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as OutboxItem);
}

export function approveOutboxItem(dataRoot: string, realm: Realm, id: string): OutboxItem {
  assertNoCrossRealm(outboxItemPath(dataRoot, realm, id), realm, dataRoot);
  const item = readOutboxItem(dataRoot, realm, id);
  const approved: OutboxItem = { ...item, status: "approved" };
  writeFileSync(outboxItemPath(dataRoot, realm, id), JSON.stringify(approved, null, 2) + "\n", "utf8");
  return approved;
}
