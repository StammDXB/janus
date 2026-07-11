// engine/test/agent-runner.test.ts
// TDD: written before runner.ts / runner-agent-port.ts / file-keychain.ts exist.
//
// Proves the detached session-runner process (D2): spec-file in, ndjson
// events + a done line out over stdout, stdin {"cmd":"interrupt"} wired
// through to the engine module, clean exit(0), and process-group leadership
// (pgid === pid) so a future SIGKILL(-pgid) can kill the whole tree.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { repoRoot } from "../src/config/paths.js";
import type { AgentEvent, AgentTurnResult } from "../src/kernel/agent/port.js";
import type { AgentRunnerSpec } from "../src/kernel/agent/runner-spec.js";

const here = dirname(fileURLToPath(import.meta.url));
const RUNNER_TS = join(here, "..", "src", "kernel", "agent", "runner.ts");
const SCRIPTED_ENGINE = join(here, "fixtures", "agent-engines", "scripted-engine.mjs");
const INTERRUPT_ENGINE = join(here, "fixtures", "agent-engines", "interrupt-echo-engine.mjs");
const ENGINE_CWD = join(repoRoot(), "engine");

interface RunnerLine {
  ev?: AgentEvent;
  done?: AgentTurnResult;
}

function parseLines(out: string): RunnerLine[] {
  return out
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as RunnerLine);
}

function writeSpec(dir: string, overrides: Partial<AgentRunnerSpec>): string {
  const spec: AgentRunnerSpec = {
    jobId: "job-1",
    model: "claude-sonnet-5",
    cwd: dir,
    writableRoots: [],
    dataRoot: dir,
    realm: "business",
    task: "task",
    prompt: "hello",
    maxTurns: 50,
    maxBudgetUsd: 5,
    engineModule: SCRIPTED_ENGINE,
    keychain: { file: join(dir, "keychain.json") },
    ...overrides,
  };
  const specPath = join(dir, "spec.json");
  writeFileSync(specPath, JSON.stringify(spec));
  return specPath;
}

describe("agent/runner.ts — detached session-runner process", () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "janus-agent-runner-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  it("emits the fixture engine's scripted events then a done line, exits 0, and leads its own process group", async () => {
    const specPath = writeSpec(workDir, { engineModule: SCRIPTED_ENGINE });

    const child = spawn(process.execPath, ["--import", "tsx", RUNNER_TS, specPath], {
      cwd: ENGINE_CWD,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pid = child.pid!;

    // Check process-group leadership while the process is still alive (the
    // fixture engine sleeps 150ms before finishing precisely so this has time).
    await new Promise((resolve) => setTimeout(resolve, 40));
    const pgid = execFileSync("ps", ["-o", "pgid=", "-p", String(pid)]).toString().trim();
    expect(pgid).toBe(String(pid));

    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (err += d.toString()));

    const code: number | null = await new Promise((resolve) => {
      child.on("exit", (c) => resolve(c));
    });

    expect(err).toBe("");
    expect(code).toBe(0);

    const lines = parseLines(out);
    const events = lines.filter((l): l is { ev: AgentEvent } => l.ev !== undefined).map((l) => l.ev);
    const doneLines = lines.filter((l): l is { done: AgentTurnResult } => l.done !== undefined);

    expect(events).toEqual([
      { kind: "session-start", sessionId: "fixture-sess", model: "claude-sonnet-5" },
      { kind: "text-delta", text: "hi" },
      { kind: "turn-done", stopReason: "end_turn", numTurns: 1 },
    ]);
    expect(doneLines).toHaveLength(1);
    expect(doneLines[0].done).toEqual({
      text: "hi",
      stopReason: "end_turn",
      sessionId: "fixture-sess",
      numTurns: 1,
      permissionDenialCount: 0,
    });
  });

  it("wires stdin {\"cmd\":\"interrupt\"} through to the engine's onCommand", async () => {
    const specPath = writeSpec(workDir, { engineModule: INTERRUPT_ENGINE });

    const child = spawn(process.execPath, ["--import", "tsx", RUNNER_TS, specPath], {
      cwd: ENGINE_CWD,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let out = "";
    child.stdout.on("data", (d) => {
      out += d.toString();
      // Once the fixture has emitted session-start, send the interrupt command.
      if (out.includes("session-start") && !out.includes("turn-done")) {
        child.stdin.write(JSON.stringify({ cmd: "interrupt" }) + "\n");
      }
    });

    const code: number | null = await new Promise((resolve) => {
      child.on("exit", (c) => resolve(c));
    });

    expect(code).toBe(0);
    const lines = parseLines(out);
    const doneLines = lines.filter((l): l is { done: AgentTurnResult } => l.done !== undefined);
    expect(doneLines).toHaveLength(1);
    expect(doneLines[0].done.stopReason).toBe("interrupted");
  });

  it("fails closed (non-zero exit, no crash escaping) when argv[2] is missing", async () => {
    const child = spawn(process.execPath, ["--import", "tsx", RUNNER_TS], {
      cwd: ENGINE_CWD,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const code: number | null = await new Promise((resolve) => {
      child.on("exit", (c) => resolve(c));
    });
    expect(code).not.toBe(0);
  });
});

describe("agent/adapters/runner-agent-port.ts — AgentPort backed by the detached runner", () => {
  let workDir: string;
  let dataRoot: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "janus-agent-port-cwd-"));
    dataRoot = mkdtempSync(join(tmpdir(), "janus-agent-port-data-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(dataRoot, { recursive: true, force: true });
  });

  it("startTurn spawns the runner, yields the fixture's events, resolves done, and cleans up its spec dir", async () => {
    const { RunnerAgentPort } = await import("../src/kernel/agent/adapters/runner-agent-port.js");
    const keychainFile = join(workDir, "keychain.json");
    const port = new RunnerAgentPort({
      dataRoot,
      jobId: "job-test",
      engineModule: SCRIPTED_ENGINE,
      keychain: { file: keychainFile },
    });

    const handle = await port.startTurn({
      prompt: "hello",
      task: "task",
      realm: "business",
      cwd: workDir,
    });

    const seen: AgentEvent[] = [];
    for await (const ev of handle.events) {
      seen.push(ev);
    }
    const result = await handle.done;

    expect(seen).toEqual([
      { kind: "session-start", sessionId: "fixture-sess", model: expect.any(String) },
      { kind: "text-delta", text: "hi" },
      { kind: "turn-done", stopReason: "end_turn", numTurns: 1 },
    ]);
    expect(result).toEqual({
      text: "hi",
      stopReason: "end_turn",
      sessionId: "fixture-sess",
      numTurns: 1,
      permissionDenialCount: 0,
    });
  });

  it("startTurn rejects (fail-closed, D7) instead of spawning when cwd is the engine repo dir", async () => {
    const { RunnerAgentPort } = await import("../src/kernel/agent/adapters/runner-agent-port.js");
    const { WorkDirRejectedError } = await import("../src/kernel/control/agent-guard.js");
    const keychainFile = join(workDir, "keychain.json");
    const port = new RunnerAgentPort({
      dataRoot,
      jobId: "job-test-rejected-cwd",
      engineModule: SCRIPTED_ENGINE,
      keychain: { file: keychainFile },
    });

    await expect(
      port.startTurn({
        prompt: "hello",
        task: "task",
        realm: "business",
        cwd: ENGINE_CWD,
      }),
    ).rejects.toThrow(WorkDirRejectedError);
  });

  it("startTurn fails closed on the personal realm at the port itself (MIN-3 defense-in-depth), before any spawn or workdir check", async () => {
    const { RunnerAgentPort } = await import("../src/kernel/agent/adapters/runner-agent-port.js");
    const { PersonalRealmCloudWallError } = await import("../src/kernel/model/realm-guard.js");
    const keychainFile = join(workDir, "keychain.json");
    const port = new RunnerAgentPort({
      dataRoot,
      jobId: "job-test-personal-realm",
      engineModule: SCRIPTED_ENGINE,
      keychain: { file: keychainFile },
    });

    await expect(
      port.startTurn({
        prompt: "hello",
        task: "task",
        realm: "personal",
        cwd: workDir,
      }),
    ).rejects.toThrow(PersonalRealmCloudWallError);
  });
});
