// engine/test/cli-fix.test.ts
//
// `janus fix <intent...>` CLI coverage for Task 9. Mirrors cli-do.test.ts's
// isolation discipline: every scenario injects its own fixture repo,
// AgentPort, auditor LLM, and Keychain via buildProgram's deps — the real
// janus repo, the real macOS Keychain, and the network are never touched.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildProgram } from "../src/cli/janus.js";
import type { AgentPort, AgentTurnArgs, AgentTurnHandle, AgentTurnResult } from "../src/kernel/agent/port.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import { engineConfigPath } from "../src/kernel/control/paths.js";
import type { CompleteResult, LLMPort } from "../src/kernel/model/port.js";

const TEMPLATE_DIR = join(process.cwd(), "test/fixtures/repair-target");
const NOW = "2026-07-12T10:00:00Z";

function git(repo: string, args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" }).toString();
}

function seedRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "janus-cli-fix-repo-"));
  cpSync(TEMPLATE_DIR, repo, { recursive: true });
  writeFileSync(
    join(repo, "engine/protected.lock.json"),
    `${JSON.stringify({ generatedAt: NOW, roots: [], fileList: [], files: { "protected.lock.json": "self" }, selfHash: "self" }, null, 2)}\n`,
  );
  git(repo, ["init", "-q", "-b", "master"]);
  git(repo, ["config", "user.email", "t@t.t"]);
  git(repo, ["config", "user.name", "t"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "init"]);

  const cfgPath = engineConfigPath();
  mkdirSync(join(cfgPath, ".."), { recursive: true });
  writeFileSync(cfgPath, `${JSON.stringify({ integrationBranch: "master" })}\n`);

  return repo;
}

class ScriptedAgentPort implements AgentPort {
  constructor(private readonly apply: (cwd: string) => void) {}
  async startTurn(args: AgentTurnArgs): Promise<AgentTurnHandle> {
    this.apply(args.cwd);
    const result: AgentTurnResult = {
      text: "", stopReason: "end_turn", sessionId: "s-1", numTurns: 1, permissionDenialCount: 0,
    };
    async function* generate() {
      yield { kind: "turn-done" as const, stopReason: "end_turn", numTurns: 1 };
    }
    return {
      events: { [Symbol.asyncIterator]: () => generate() },
      async interrupt(): Promise<void> {},
      kill(): void {},
      done: Promise.resolve(result),
    };
  }
}

function passAuditor(): LLMPort {
  return {
    async complete(): Promise<CompleteResult> {
      return { text: '{"verdict":"PASS","findings":[]}', model: "fake" };
    },
  };
}

describe.skipIf(process.platform !== "darwin")("janus fix", () => {
  let dataRoot: string;
  let repo: string;
  let savedExitCode: number | undefined;

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-cli-fix-data-"));
    initData(dataRoot);
    repo = seedRepo();
    savedExitCode = process.exitCode;
    process.exitCode = 0;
  });

  afterEach(() => {
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(repo, { recursive: true, force: true });
    process.exitCode = savedExitCode;
  });

  it("prints the refusal card verbatim and exits non-zero when preflight refuses", async () => {
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => {
      logs.push(String(m));
    });
    const dirtyRepo = seedRepo();
    writeFileSync(join(dirtyRepo, "untracked.txt"), "oops\n");

    try {
      await buildProgram({
        agentPort: new ScriptedAgentPort(() => {}),
        auditorLlm: passAuditor(),
        keychain: new InMemoryKeychain(),
        repoRoot: dirtyRepo,
      }).parseAsync(["node", "janus", "fix", "the button does nothing", "--data", dataRoot]);
    } finally {
      logSpy.mockRestore();
      rmSync(dirtyRepo, { recursive: true, force: true });
    }

    expect(process.exitCode).toBe(1);
    expect(logs.join("\n")).toContain("self-repair refused:");
    expect(logs.join("\n")).toContain("You have uncommitted changes in janus. Commit or stash them and ask me again.");
  });

  it("happy path: prints the proposal id and exits 0", async () => {
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => {
      logs.push(String(m));
    });

    const agent = new ScriptedAgentPort((cwd) => {
      writeFileSync(
        join(cwd, "engine/src/calc.ts"),
        "export function subtract(a: number, b: number): number {\n  return a - b;\n}\n\nexport function double(a: number): number {\n  return a * 2;\n}\n",
      );
      writeFileSync(
        join(cwd, "engine/test/subtract-fix.test.ts"),
        'import { describe, it, expect } from "vitest";\nimport { subtract } from "../src/calc.js";\ndescribe("subtract (fixed)", () => {\n  it("actually subtracts", () => { expect(subtract(5, 2)).toBe(3); });\n});\n',
      );
    });

    try {
      await buildProgram({
        agentPort: agent,
        auditorLlm: passAuditor(),
        keychain: new InMemoryKeychain(),
        repoRoot: repo,
      }).parseAsync(["node", "janus", "fix", "subtract is broken", "--slug", "subtract-fix", "--data", dataRoot]);
    } finally {
      logSpy.mockRestore();
    }

    expect(process.exitCode).toBe(0);
    expect(logs.join("\n")).toContain("proposal engine-fix-subtract-fix ready");
  }, 60_000);
});
