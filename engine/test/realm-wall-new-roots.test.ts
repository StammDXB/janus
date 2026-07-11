import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { assertNoCrossRealm } from "../src/kernel/realm.js";
import { credentialsDir } from "../src/kernel/control/paths.js";

const ROOT = "/tmp/janus-fake-data";

// Credentials no longer live under dataRoot (S3 vault migration — see
// s3-t8-credentials): they live under JANUS_CONTROL_HOME via
// kernel/control/paths.ts#credentialsDir(). assertNoCrossRealm's containment
// check follows that move, so these assertions now target the new root
// instead of the legacy dataRoot/control/credentials/<realm> path.
describe("BC7/BC10 realm wall — credentials + outbox roots", () => {
  it("blocks a personal credentials path under the business realm", () => {
    const personalCreds = join(credentialsDir(), "personal");
    expect(() => assertNoCrossRealm(personalCreds, "business", ROOT)).toThrow(/Cross-realm/);
  });

  it("blocks a business outbox path under the personal realm", () => {
    const bizOutbox = join(ROOT, "outbox", "business");
    expect(() => assertNoCrossRealm(bizOutbox, "personal", ROOT)).toThrow(/Cross-realm/);
  });

  it("allows the same-realm credentials and outbox paths", () => {
    expect(() => assertNoCrossRealm(join(credentialsDir(), "business"), "business", ROOT)).not.toThrow();
    expect(() => assertNoCrossRealm(join(ROOT, "outbox", "personal"), "personal", ROOT)).not.toThrow();
  });
});
