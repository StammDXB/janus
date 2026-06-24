import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { draftToOutbox, approveOutboxItem, readOutboxItem } from "../src/kernel/control/outbox.js";
import {
  requestCredential, readCredential, getCredentialSecret, revokeCredential,
} from "../src/kernel/control/credentials.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";

const NOW = "2026-06-23T10:00:00Z";

describe("realm-wall: path-traversal guard", () => {
  let dataRoot: string;
  let kc: InMemoryKeychain;

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-traversal-"));
    initData(dataRoot);
    kc = new InMemoryKeychain();
  });

  // --- OUTBOX: traversal IDs must be rejected ---

  it("approveOutboxItem rejects a traversal id", () => {
    expect(() => approveOutboxItem(dataRoot, "business", "../personal/evil")).toThrow(/invalid outbox id/);
  });

  it("readOutboxItem rejects a traversal id", () => {
    expect(() => readOutboxItem(dataRoot, "business", "../personal/evil")).toThrow(/invalid outbox id/);
  });

  // --- CREDENTIALS: traversal names must be rejected ---

  it("readCredential rejects a traversal name", () => {
    expect(() => readCredential(dataRoot, "business", "../personal/evil")).toThrow(/invalid credential name/);
  });

  it("getCredentialSecret rejects a traversal name", () => {
    expect(() => getCredentialSecret(dataRoot, kc, "business", "../personal/evil")).toThrow(/invalid credential name/);
  });

  it("revokeCredential rejects a traversal name", () => {
    expect(() => revokeCredential(dataRoot, kc, "business", "../personal/evil", NOW)).toThrow(/invalid credential name/);
  });

  // --- LEGITIMATE IDs/NAMES still work ---

  it("approveOutboxItem accepts a legitimate generated id", () => {
    const item = draftToOutbox(dataRoot, "business", { kind: "report", title: "Nudge", body: "ok" }, NOW);
    const approved = approveOutboxItem(dataRoot, "business", item.id);
    expect(approved.status).toBe("approved");
  });

  it("readCredential accepts a legitimate name after request", () => {
    requestCredential(dataRoot, {
      name: "reminders", realm: "business", service: "janus", account: "biz:reminders",
      scope: "read-write reminders", autonomyLevel: "A1",
    }, NOW);
    const ref = readCredential(dataRoot, "business", "reminders");
    expect(ref.name).toBe("reminders");
  });
});
