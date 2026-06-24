// janus/engine/test/smoke.test.ts
import { describe, it, expect } from "vitest";
import { JANUS_VERSION } from "../src/index.js";

describe("engine smoke", () => {
  it("exposes a version string", () => {
    expect(typeof JANUS_VERSION).toBe("string");
    expect(JANUS_VERSION.length).toBeGreaterThan(0);
  });
});
