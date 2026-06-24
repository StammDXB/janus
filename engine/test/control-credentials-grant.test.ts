// engine/test/control-credentials-grant.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import {
  requestCredential, grantCredential, getCredentialSecret, revokeCredential,
  readCredential, credentialPath,
} from "../src/kernel/control/credentials.js";

const NOW = "2026-06-23T10:00:00Z";
const SECRET = "super-secret-token-value-12345";

describe("BC7 grant/get/revoke", () => {
  let dataRoot: string; let kc: InMemoryKeychain;
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-credg-")); initData(dataRoot);
    kc = new InMemoryKeychain();
    requestCredential(dataRoot, { name: "reminders", realm: "business", service: "janus", account: "biz:reminders", scope: "rw", autonomyLevel: "A1" }, NOW);
  });

  it("stores the secret ONLY in the keychain — never in any file", () => {
    const ref = grantCredential(dataRoot, kc, { name: "reminders", realm: "business", secret: SECRET }, NOW);
    expect(ref.status).toBe("granted");
    expect(ref.grantedAt).toBe(NOW);
    // The on-disk credential object must NOT contain the secret value.
    const raw = readFileSync(credentialPath(dataRoot, "business", "reminders"), "utf8");
    expect(raw.includes(SECRET)).toBe(false);
    // The secret IS retrievable from the keychain.
    expect(getCredentialSecret(dataRoot, kc, "business", "reminders")).toBe(SECRET);
  });

  it("revoke deletes the secret from the keychain and marks the object revoked", () => {
    grantCredential(dataRoot, kc, { name: "reminders", realm: "business", secret: SECRET }, NOW);
    const ref = revokeCredential(dataRoot, kc, "business", "reminders", "2026-06-23T12:00:00Z");
    expect(ref.status).toBe("revoked");
    expect(ref.revokedAt).toBe("2026-06-23T12:00:00Z");
    expect(getCredentialSecret(dataRoot, kc, "business", "reminders")).toBeNull();
    expect(readCredential(dataRoot, "business", "reminders").status).toBe("revoked");
  });
});
