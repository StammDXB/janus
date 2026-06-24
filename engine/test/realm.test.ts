import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { resolveRealm, realmPaths, assertNoCrossRealm } from "../src/kernel/realm.js";

describe("realm wall", () => {
  it("resolves valid realms and rejects unknown", () => {
    expect(resolveRealm("business")).toBe("business");
    expect(resolveRealm("Personal")).toBe("personal");
    expect(() => resolveRealm("work")).toThrowError(/unknown realm/i);
  });

  it("scopes paths to the realm", () => {
    const p = realmPaths("/data", "business");
    expect(p.memory).toBe("/data/memory/business");
    expect(p.work).toBe("/data/realms/business");
  });

  it("blocks cross-realm access", () => {
    expect(() => assertNoCrossRealm("/data/memory/personal/x.md", "business", "/data"))
      .toThrowError(/cross-realm/i);
    expect(() => assertNoCrossRealm("/data/memory/business/x.md", "business", "/data"))
      .not.toThrow();
  });

  it("blocks a personal integrations path under the business realm", () => {
    const dataRoot = "/tmp/janus-realm-fixture";
    const personalIntegrations = join(dataRoot, "integrations", "personal");
    expect(() => assertNoCrossRealm(personalIntegrations, "business", dataRoot)).toThrow(/Cross-realm/);
  });

  it("allows a same-realm integrations path", () => {
    const dataRoot = "/tmp/janus-realm-fixture";
    const businessIntegrations = join(dataRoot, "integrations", "business");
    expect(() => assertNoCrossRealm(businessIntegrations, "business", dataRoot)).not.toThrow();
  });
});
