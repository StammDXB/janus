import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { assertNoCrossRealm } from "../src/kernel/realm.js";

const ROOT = "/tmp/janus-fake-data";

describe("BC7/BC10 realm wall — credentials + outbox roots", () => {
  it("blocks a personal credentials path under the business realm", () => {
    const personalCreds = join(ROOT, "control", "credentials", "personal");
    expect(() => assertNoCrossRealm(personalCreds, "business", ROOT)).toThrow(/Cross-realm/);
  });

  it("blocks a business outbox path under the personal realm", () => {
    const bizOutbox = join(ROOT, "outbox", "business");
    expect(() => assertNoCrossRealm(bizOutbox, "personal", ROOT)).toThrow(/Cross-realm/);
  });

  it("allows the same-realm credentials and outbox paths", () => {
    expect(() => assertNoCrossRealm(join(ROOT, "control", "credentials", "business"), "business", ROOT)).not.toThrow();
    expect(() => assertNoCrossRealm(join(ROOT, "outbox", "personal"), "personal", ROOT)).not.toThrow();
  });
});
