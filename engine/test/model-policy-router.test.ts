import { describe, it, expect } from "vitest";
import { resolveModel, makePolicyRouter } from "../src/kernel/model/router.js";
import { DEFAULT_MODEL_POLICY } from "../src/kernel/model/policy.js";
import type { CompleteRequest, CompleteResult, LLMPort } from "../src/kernel/model/port.js";

describe("resolveModel", () => {
  it("resolves per-class defaults", () => {
    expect(resolveModel(DEFAULT_MODEL_POLICY, "score", {})).toEqual({ model: "claude-haiku-4-5" });
    expect(resolveModel(DEFAULT_MODEL_POLICY, "judge", {})).toEqual({ model: "claude-opus-4-8" });
    expect(resolveModel(DEFAULT_MODEL_POLICY, "chat", {})).toEqual({ model: "claude-sonnet-5" });
  });

  it("falls back to policy.default when task is undefined", () => {
    expect(resolveModel(DEFAULT_MODEL_POLICY, undefined, {})).toEqual({
      model: DEFAULT_MODEL_POLICY.default,
    });
  });

  it("env override applies to unpinned classes", () => {
    expect(
      resolveModel(DEFAULT_MODEL_POLICY, "chat", { envOverride: "claude-haiku-4-5" })
    ).toEqual({ model: "claude-haiku-4-5" });
  });

  it("env override is ignored for pinned classes", () => {
    expect(
      resolveModel(DEFAULT_MODEL_POLICY, "audit", { envOverride: "claude-haiku-4-5" })
    ).toEqual({ model: "claude-opus-4-8" });
  });

  it("degrades when the resolved model is unavailable", () => {
    const availability = { isUnavailable: (m: string) => m === "claude-opus-4-8" };
    expect(resolveModel(DEFAULT_MODEL_POLICY, "predict", { availability })).toEqual({
      model: "claude-sonnet-5",
      degradedFrom: "claude-opus-4-8",
    });
  });

  it("pinned classes never degrade", () => {
    const availability = { isUnavailable: (m: string) => m === "claude-opus-4-8" };
    expect(resolveModel(DEFAULT_MODEL_POLICY, "audit", { availability })).toEqual({
      model: "claude-opus-4-8",
    });
  });

  it("returns the end of the degrade chain rather than throwing when everything is unavailable", () => {
    const availability = { isUnavailable: () => true };
    expect(resolveModel(DEFAULT_MODEL_POLICY, "predict", { availability })).toEqual({
      model: "claude-haiku-4-5",
      degradedFrom: "claude-opus-4-8",
    });
  });
});

describe("makePolicyRouter", () => {
  it("resolves the model onto the request before calling the inner port", async () => {
    let lastRequest: CompleteRequest | undefined;
    const inner: LLMPort = {
      async complete(req: CompleteRequest): Promise<CompleteResult> {
        lastRequest = { ...req };
        return { text: "ok", model: req.model ?? "unset" };
      },
    };
    const router = makePolicyRouter({ policy: DEFAULT_MODEL_POLICY, inner });
    await router.complete({ system: "s", messages: [], task: "score" });
    expect(lastRequest?.model).toBe("claude-haiku-4-5");
  });

  it("fires onDegrade exactly once when a model degrades, and never mutates the original request", async () => {
    const inner: LLMPort = {
      async complete(req: CompleteRequest): Promise<CompleteResult> {
        return { text: "ok", model: req.model ?? "unset" };
      },
    };
    const availability = { isUnavailable: (m: string) => m === "claude-opus-4-8" };
    const degrades: Array<{ task: string | undefined; from: string; to: string }> = [];
    const router = makePolicyRouter({
      policy: DEFAULT_MODEL_POLICY,
      inner,
      availability,
      onDegrade: (e) => degrades.push(e),
    });
    const req: CompleteRequest = { system: "s", messages: [], task: "predict" };
    await router.complete(req);
    expect(degrades).toEqual([{ task: "predict", from: "claude-opus-4-8", to: "claude-sonnet-5" }]);
    expect(req.model).toBeUndefined();
  });
});
