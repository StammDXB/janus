import { describe, it, expect } from "vitest";
import { makeRealmModelGuard, PersonalRealmCloudWallError } from "../src/kernel/model/realm-guard.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { Realm } from "../src/kernel/realm.js";

const req = { system: "s", messages: [{ role: "user" as const, content: "hi" }] };

describe("makeRealmModelGuard", () => {
  it("delegates to inner for the business realm", async () => {
    const guard = makeRealmModelGuard({ inner: new FakeAdapter("cloud-ok"), realmOf: () => "business" as Realm });
    const res = await guard.complete(req);
    expect(res.text).toBe("cloud-ok");
  });

  it("refuses (fail-closed) for the personal realm when no local model exists", async () => {
    const guard = makeRealmModelGuard({ inner: new FakeAdapter("LEAK"), realmOf: () => "personal" as Realm });
    await expect(guard.complete(req)).rejects.toBeInstanceOf(PersonalRealmCloudWallError);
  });

  it("routes personal to the local model when one is supplied", async () => {
    const guard = makeRealmModelGuard({
      inner: new FakeAdapter("CLOUD"), localModel: new FakeAdapter("local-ok"), realmOf: () => "personal" as Realm,
    });
    const res = await guard.complete(req);
    expect(res.text).toBe("local-ok");
  });

  it("evaluates the realm per-call: a flip to personal is walled even after a business call", async () => {
    let realm: Realm = "business";
    const guard = makeRealmModelGuard({ inner: new FakeAdapter("cloud"), realmOf: () => realm });
    expect((await guard.complete(req)).text).toBe("cloud");
    realm = "personal";
    await expect(guard.complete(req)).rejects.toBeInstanceOf(PersonalRealmCloudWallError);
  });
});
