// engine/test/agent-pause-kills.integration.test.ts
// TDD (T8, LOAD-BEARING): this is the proof that a `janus pause` actually
// kills a live agent session's subprocess tree, not just the runner's own
// process — before any wiring elsewhere gets to claim that safety property.
//
// Phase 1 (sleeping-engine.mjs): a real RunnerAgentPort + AgentSessionRegistry
// session whose fixture engine spawns `sleep 300` WITHOUT `detached` (so it
// stays in the runner's own process group, exactly like a real Bash tool
// call would). Once the sleep pid is on disk, engagePause() is called from
// the parent test process (same JANUS_CONTROL_HOME, inherited by the child).
// Within killswitchPollMs + graceMs the registry must: interrupt, then
// SIGKILL the runner's whole process group — killing the un-awaited sleep
// child too — and settle `done` with AgentSessionKilledError, with the kill
// ledgered.
//
// Phase 2 (two-tools-engine.mjs): the real decideToolUse chokepoint is
// re-checked on every tool call, not cached for the turn — a pause engaged
// strictly between two calls in the same running session flips only the
// second decision to deny+interrupt.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentSessionKilledError, AgentSessionRegistry } from "../src/kernel/agent/registry.js";
import { engagePause } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";

const here = dirname(fileURLToPath(import.meta.url));
const SLEEPING_ENGINE = join(here, "fixtures", "agent-engines", "sleeping-engine.mjs");
const TWO_TOOLS_ENGINE = join(here, "fixtures", "agent-engines", "two-tools-engine.mjs");

function pidAlive(pid: number): boolean {
  try {
    execFileSync("ps", ["-p", String(pid)], { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate: () => boolean, timeoutMs: number, intervalMs = 20): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  if (!predicate()) throw new Error(`waitFor: condition never became true within ${timeoutMs}ms`);
}

/** Drains an AgentTurnHandle's events in the background so the child's
 *  stdout pipe never backs up while the test is busy polling files. */
function drainInBackground(events: AsyncIterable<unknown>): void {
  void (async () => {
    for await (const _ev of events) {
      // no-op — draining is the point
    }
  })();
}

describe("agent pause kills subprocess — integration (T8, LOAD-BEARING)", () => {
  let workDir: string;
  let dataRoot: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "janus-pause-kill-cwd-"));
    dataRoot = mkdtempSync(join(tmpdir(), "janus-pause-kill-data-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(dataRoot, { recursive: true, force: true });
  });

  it(
    "engagePause SIGKILLs the runner's whole process group — the un-awaited sleep subprocess dies too — and ledgers the kill",
    async () => {
      const { RunnerAgentPort } = await import("../src/kernel/agent/adapters/runner-agent-port.js");
      const port = new RunnerAgentPort({
        dataRoot,
        jobId: "job-pause-kill",
        engineModule: SLEEPING_ENGINE,
        keychain: { file: join(workDir, "keychain.json") },
      });
      const registry = new AgentSessionRegistry({ killswitchPollMs: 100, graceMs: 200 });

      const handle = await port.startTurn({
        prompt: "sleep",
        task: "task",
        realm: "business",
        cwd: workDir,
      });
      const governed = registry.register("job-pause-kill", handle);
      drainInBackground(governed.events);

      const pidFile = join(workDir, "sleep.pid");
      await waitFor(() => existsSync(pidFile), 5000);
      const sleepPid = Number(readFileSync(pidFile, "utf8").trim());
      expect(pidAlive(sleepPid)).toBe(true);

      engagePause("test", new Date().toISOString());

      await expect(governed.done).rejects.toBeInstanceOf(AgentSessionKilledError);

      // The bash-analogue subprocess is dead, not awaited to completion.
      await waitFor(() => !pidAlive(sleepPid), 5000);
      expect(pidAlive(sleepPid)).toBe(false);

      const entry = readLedger().find((e) => e.type === "agent-session-killed");
      expect(entry).toBeDefined();
      expect(entry?.payload?.reason).toBe("killswitch");
    },
    10_000,
  );

  it(
    "re-checks the killswitch per tool call: a pause engaged between two calls flips only the second to deny+interrupt",
    async () => {
      const { RunnerAgentPort } = await import("../src/kernel/agent/adapters/runner-agent-port.js");
      const port = new RunnerAgentPort({
        dataRoot,
        jobId: "job-two-tools",
        engineModule: TWO_TOOLS_ENGINE,
        keychain: { file: join(workDir, "keychain.json") },
      });

      const handle = await port.startTurn({
        prompt: "two tools",
        task: "task",
        realm: "business",
        cwd: workDir,
      });

      let sawFirstDecision = false;
      void (async () => {
        for await (const ev of handle.events) {
          if (ev.kind === "tool-decision" && ev.toolUseId === "call-1") {
            sawFirstDecision = true;
          }
        }
      })();

      await waitFor(() => sawFirstDecision, 5000);
      engagePause("test two-tools", new Date().toISOString());
      await handle.interrupt(); // fixture-local "proceed to call 2" signal

      const result = await handle.done;
      const { first, second } = JSON.parse(result.text) as {
        first: { behavior: string };
        second: { behavior: string; message: string; interrupt?: boolean };
      };
      expect(first.behavior).toBe("allow");
      expect(second).toEqual({ behavior: "deny", message: expect.any(String), interrupt: true });
    },
    10_000,
  );
});
