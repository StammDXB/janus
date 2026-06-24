import { describe, it, expect } from "vitest";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";

describe("BC7 InMemoryKeychain", () => {
  it("round-trips set/get and returns null after delete", () => {
    const kc = new InMemoryKeychain();
    expect(kc.getSecret("janus", "biz:acme")).toBeNull();
    kc.setSecret("janus", "biz:acme", "shhh-token");
    expect(kc.getSecret("janus", "biz:acme")).toBe("shhh-token");
    kc.deleteSecret("janus", "biz:acme");
    expect(kc.getSecret("janus", "biz:acme")).toBeNull();
  });

  it("keys by both service and account (no cross-leak)", () => {
    const kc = new InMemoryKeychain();
    kc.setSecret("janus", "biz:a", "A");
    kc.setSecret("janus", "per:a", "B");
    expect(kc.getSecret("janus", "biz:a")).toBe("A");
    expect(kc.getSecret("janus", "per:a")).toBe("B");
  });
});
