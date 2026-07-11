import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePinGuard } from "../src/kernel/model/pin-guard.js";
import { makeRealmModelGuard, PersonalRealmCloudWallError } from "../src/kernel/model/realm-guard.js";
import { DEFAULT_MODEL_POLICY } from "../src/kernel/model/policy.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { initData } from "../src/cli/init.js";
import { buildGuardedPort } from "../src/cli/janus.js";
import type { Realm } from "../src/kernel/realm.js";

function withData<T>(fn: (d: string) => T): T {
  const d = mkdtempSync(join(tmpdir(), "janus-pin-guard-"));
  initData(d);
  try {
    return fn(d);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

describe("the pre-pin-guard hazard (documents why the pin guard exists)", () => {
  it("without a pin guard, a business audit call reaches the plain realm guard's inner port", async () => {
    const governedCapture = new FakeAdapter("governed-reached");
    const localCapture = new FakeAdapter("LOCAL-LEAK");
    const guard = makeRealmModelGuard({ inner: governedCapture, realmOf: () => "business" as Realm, localModel: localCapture });
    const res = await guard.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "audit" });
    expect(res.text).toBe("governed-reached");
  });
});

describe("makePinGuard", () => {
  it("throws PersonalRealmCloudWallError for a pinned task in the personal realm, even though a local model exists on the inner chain", async () => {
    const cloudCapture = new FakeAdapter("CLOUD-REACHED");
    const localCapture = new FakeAdapter("local-ok");
    const walled = makeRealmModelGuard({ inner: cloudCapture, realmOf: () => "personal" as Realm, localModel: localCapture });
    const pinGuard = makePinGuard({ policy: DEFAULT_MODEL_POLICY, realmOf: () => "personal" as Realm, cloud: cloudCapture, inner: walled });

    await expect(
      pinGuard.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "audit" }),
    ).rejects.toBeInstanceOf(PersonalRealmCloudWallError);
  });

  it("routes an unpinned task in the personal realm to the local model, unchanged", async () => {
    const cloudCapture = new FakeAdapter("CLOUD-REACHED");
    const localCapture = new FakeAdapter("local-ok");
    const walled = makeRealmModelGuard({ inner: cloudCapture, realmOf: () => "personal" as Realm, localModel: localCapture });
    const pinGuard = makePinGuard({ policy: DEFAULT_MODEL_POLICY, realmOf: () => "personal" as Realm, cloud: cloudCapture, inner: walled });

    const res = await pinGuard.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "chat" });
    expect(res.text).toBe("local-ok");
  });

  it("routes a pinned task in the business realm to the cloud port", async () => {
    const cloudCapture = new FakeAdapter("CLOUD-REACHED");
    const inner = new FakeAdapter("INNER-SHOULD-NOT-BE-REACHED");
    const pinGuard = makePinGuard({ policy: DEFAULT_MODEL_POLICY, realmOf: () => "business" as Realm, cloud: cloudCapture, inner });

    const res = await pinGuard.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "audit" });
    expect(res.text).toBe("CLOUD-REACHED");
  });
});

describe("JANUS_MODEL exemption for pinned classes, through the full buildGuardedPort chain", () => {
  afterEach(() => { delete process.env.JANUS_MODEL; });

  it("ignores JANUS_MODEL for an audit (pinned) task and still resolves claude-opus-4-8", async () => {
    await withData(async (d) => {
      process.env.JANUS_MODEL = "claude-haiku-4-5";
      const fake = new FakeAdapter("ok");
      const port = buildGuardedPort(d, () => "business", "test-job", { adapter: fake });
      await port.complete({ system: "s", messages: [{ role: "user", content: "x" }], task: "audit" });
      expect(fake.lastRequest?.model).toBe("claude-opus-4-8");
    });
  });
});
