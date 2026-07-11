import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { requestCredential, readCredential, listCredentials, credentialPath, credentialsDir } from "../src/kernel/control/credentials.js";
import { assertNoCrossRealm } from "../src/kernel/realm.js";

const NOW = "2026-06-23T10:00:00Z";

describe("BC7 requestCredential", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-cred-")); initData(dataRoot); });

  it("writes a realm-scoped requested credential with no secret value", () => {
    const ref = requestCredential({
      name: "reminders", realm: "business", service: "janus", account: "biz:reminders",
      scope: "read-write reminders", autonomyLevel: "A1",
    }, NOW);
    expect(ref.status).toBe("requested");
    expect(ref.realm).toBe("business");
    const raw = readFileSync(credentialPath("business", "reminders"), "utf8");
    expect(raw).not.toMatch(/"secret"|password/i); // metadata carries no secret value field
    expect(readCredential("business", "reminders").scope).toBe("read-write reminders");
    expect(listCredentials("business").length).toBe(1);
    expect(listCredentials("personal").length).toBe(0); // realm wall
  });

  it("rejects an invalid credential name", () => {
    expect(() => requestCredential({
      name: "../escape", realm: "business", service: "janus", account: "x", scope: "y", autonomyLevel: "A1",
    }, NOW)).toThrow(/invalid credential name/);
  });

  it("writes under JANUS_CONTROL_HOME, independent of any dataRoot", () => {
    requestCredential({
      name: "probe", realm: "business", service: "janus", account: "biz:probe",
      scope: "rw", autonomyLevel: "A1",
    }, NOW);
    const p = credentialPath("business", "probe");
    expect(p.startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);
    expect(p.startsWith(dataRoot)).toBe(false);
  });

  it("realm wall guards the new credentials root (not just the legacy dataRoot/control path)", () => {
    expect(() => assertNoCrossRealm(join(credentialsDir("personal")), "business", dataRoot)).toThrow(/Cross-realm access blocked/);
  });
});
