// engine/test/web-tools.test.ts
// TDD: tests written BEFORE web-tools.ts exists.
// Covers the S7 T3 web.fetch tool: validate() rejects bad urls, handler
// refuses when web is disabled/unallowlisted, and returns fenced content
// on the governed happy path (fetch injected via ctx — no real network).

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { describe, it, expect } from "vitest";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import type { ToolCtx } from "../src/kernel/tools/types.js";
import { isFenced } from "../src/kernel/agent/quarantine.js";
import { webAllowlistPath, configPath } from "../src/kernel/control/paths.js";

const NOW = "2026-07-12T00:00:00.000Z";

function makeCtx(overrides?: Partial<ToolCtx>): ToolCtx {
  return { dataRoot: "/unused", realm: "business", now: NOW, ...overrides };
}

function findTool(name: string) {
  const t = V1_TOOLS.find((t) => t.name === name);
  if (!t) throw new Error(`Tool not found in V1_TOOLS: ${name}`);
  return t;
}

function seedAllowlist(allow: string[]): void {
  const p = webAllowlistPath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify({ allow }, null, 2));
}

function seedWebEnabled(webEnabled: boolean): void {
  const p = configPath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify({ webEnabled }, null, 2));
}

function fakeResponse(status: number, body: string): Response {
  const bytes = new TextEncoder().encode(body);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return {
    status,
    headers: { get: () => null } as unknown as Headers,
    body: stream,
  } as unknown as Response;
}

describe("web.fetch tool", () => {
  it("is registered in V1_TOOLS with autonomy read", () => {
    const tool = findTool("web.fetch");
    expect(tool.autonomy).toBe("read");
  });

  it("validate rejects a non-string url", () => {
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: 42 });
    expect(v.ok).toBe(false);
  });

  it("validate rejects an empty url", () => {
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: "" });
    expect(v.ok).toBe(false);
  });

  it("validate rejects a file: url", () => {
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: "file:///etc/passwd" });
    expect(v.ok).toBe(false);
  });

  it("validate accepts a well-formed https url", () => {
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: "https://docs.example.com/page" });
    expect(v.ok).toBe(true);
  });

  it("handler refuses with a disabled message when webEnabled is false", async () => {
    seedWebEnabled(false);
    seedAllowlist(["docs.example.com"]);
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: "https://docs.example.com/page" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await tool.handler(v.args, makeCtx());
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/disabled/);
  });

  it("handler refuses with a disabled message when webEnabled is true but the allowlist is empty", async () => {
    seedWebEnabled(true);
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: "https://docs.example.com/page" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await tool.handler(v.args, makeCtx());
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/disabled/);
  });

  it("handler returns fenced content on the governed happy path (injected fetch, no real network)", async () => {
    seedWebEnabled(true);
    seedAllowlist(["docs.example.com"]);
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: "https://docs.example.com/page" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const fetchImpl = (async () => fakeResponse(200, "clean governed content")) as typeof fetch;
    const res = await tool.handler(v.args, makeCtx({ fetchImpl }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.data as { fenced: string; host: string };
    expect(isFenced(data.fenced)).toBe(true);
    expect(data.fenced).toContain("clean governed content");
    expect(data.host).toBe("docs.example.com");
  });

  it("handler denies a non-allowlisted host even when webEnabled is true", async () => {
    seedWebEnabled(true);
    seedAllowlist(["docs.example.com"]);
    const tool = findTool("web.fetch");
    const v = tool.validate({ url: "https://evil.example/page" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const fetchImpl = (async () => fakeResponse(200, "hi")) as typeof fetch;
    const res = await tool.handler(v.args, makeCtx({ fetchImpl }));
    expect(res.ok).toBe(false);
  });
});
