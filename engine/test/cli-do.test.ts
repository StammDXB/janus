// engine/test/cli-do.test.ts
//
// `janus do <task...> --cwd <dir>` — CLI-level tests for T11: missing
// required option surfaces as a commander error; a rejected scoped-workdir
// (nonexistent, or inside the control home) exits non-zero with a
// fail-closed message and never spawns; the personal realm is refused at the
// cloud wall; the happy path (an injected FakeAgentPort, mirroring
// buildGuardedPort's deps.adapter seam) streams text-delta to stdout and
// prints the "[realm · model]" footer.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initData } from "../src/cli/init.js";
import { buildProgram } from "../src/cli/janus.js";
import { FakeAgentPort } from "../src/kernel/agent/adapters/fake-agent.js";
import type { AgentTurnResult } from "../src/kernel/agent/port.js";
import { controlHome } from "../src/kernel/control/paths.js";

describe("janus do", () => {
  let dataRoot: string;
  let cwd: string;
  let savedExitCode: number | undefined;

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-cli-do-data-"));
    initData(dataRoot);
    cwd = mkdtempSync(join(tmpdir(), "janus-cli-do-cwd-"));
    savedExitCode = process.exitCode;
    process.exitCode = 0;
  });

  afterEach(() => {
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
    process.exitCode = savedExitCode;
  });

  it("errors when --cwd is missing (commander required-option error)", async () => {
    const stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      await expect(
        buildProgram().parseAsync(["node", "janus", "do", "say hi", "--data", dataRoot]),
      ).rejects.toThrow();
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it("refuses a nonexistent --cwd, exits non-zero with a fail-closed message, never spawns", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((m?: unknown) => { logs.push(String(m)); });
    const missing = join(tmpdir(), "janus-do-does-not-exist-" + Date.now());
    try {
      await buildProgram().parseAsync(
        ["node", "janus", "do", "say hi", "--cwd", missing, "--data", dataRoot],
      );
    } finally {
      spy.mockRestore();
    }
    expect(process.exitCode).toBe(1);
    expect(logs.join("\n")).toMatch(/does not exist|WorkDirRejectedError|Work directory rejected/);
    expect(existsSync(missing)).toBe(false);
  });

  it("refuses --cwd inside the control home, exits non-zero, never spawns", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((m?: unknown) => { logs.push(String(m)); });
    try {
      await buildProgram().parseAsync(
        ["node", "janus", "do", "say hi", "--cwd", controlHome(), "--data", dataRoot],
      );
    } finally {
      spy.mockRestore();
    }
    expect(process.exitCode).toBe(1);
    expect(logs.join("\n")).toMatch(/control home|Work directory rejected/);
  });

  it("refuses --realm personal at the cloud wall before any spawn", async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((m?: unknown) => { logs.push(String(m)); });
    try {
      await buildProgram().parseAsync(
        ["node", "janus", "do", "say hi", "--cwd", cwd, "--realm", "personal", "--data", dataRoot],
      );
    } finally {
      spy.mockRestore();
    }
    expect(process.exitCode).toBe(1);
    expect(logs.join("\n")).toMatch(/cloud-walled|PersonalRealmCloudWallError/);
  });

  it("happy path: streams text-delta to stdout and prints the [realm · model] footer, exits 0", async () => {
    const result: AgentTurnResult = {
      text: "hello janus",
      stopReason: "end_turn",
      sessionId: "sess-1",
      numTurns: 1,
      permissionDenialCount: 0,
    };
    const fake = new FakeAgentPort({
      events: [
        { kind: "session-start", sessionId: "sess-1", model: "claude-sonnet-5" },
        { kind: "text-delta", text: "hello " },
        { kind: "text-delta", text: "janus" },
        { kind: "turn-done", stopReason: "end_turn", numTurns: 1 },
      ],
      result,
    });

    const stdoutChunks: string[] = [];
    const stdoutSpy = vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      stdoutChunks.push(String(chunk));
      return true;
    });
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => { logs.push(String(m)); });

    try {
      await buildProgram({ agentPort: fake }).parseAsync(
        ["node", "janus", "do", "create", "hello.txt", "--cwd", cwd, "--data", dataRoot],
      );
    } finally {
      stdoutSpy.mockRestore();
      logSpy.mockRestore();
    }

    expect(stdoutChunks.join("")).toBe("hello janus");
    expect(logs.join("\n")).toMatch(/\[business · claude-sonnet-5\]/);
    expect(process.exitCode).toBe(0);
  });
});
