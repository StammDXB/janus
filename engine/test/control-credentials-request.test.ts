import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { requestCredential, readCredential, listCredentials, credentialPath } from "../src/kernel/control/credentials.js";

const NOW = "2026-06-23T10:00:00Z";

describe("BC7 requestCredential", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-cred-")); initData(dataRoot); });

  it("writes a realm-scoped requested credential with no secret value", () => {
    const ref = requestCredential(dataRoot, {
      name: "reminders", realm: "business", service: "janus", account: "biz:reminders",
      scope: "read-write reminders", autonomyLevel: "A1",
    }, NOW);
    expect(ref.status).toBe("requested");
    expect(ref.realm).toBe("business");
    const raw = readFileSync(credentialPath(dataRoot, "business", "reminders"), "utf8");
    expect(raw).not.toMatch(/"secret"|password/i); // metadata carries no secret value field
    expect(readCredential(dataRoot, "business", "reminders").scope).toBe("read-write reminders");
    expect(listCredentials(dataRoot, "business").length).toBe(1);
    expect(listCredentials(dataRoot, "personal").length).toBe(0); // realm wall
  });

  it("rejects an invalid credential name", () => {
    expect(() => requestCredential(dataRoot, {
      name: "../escape", realm: "business", service: "janus", account: "x", scope: "y", autonomyLevel: "A1",
    }, NOW)).toThrow(/invalid credential name/);
  });
});
