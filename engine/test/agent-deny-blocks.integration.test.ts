// engine/test/agent-deny-blocks.integration.test.ts
// TDD (T9, LOAD-BEARING): this is the proof that "deny" actually blocks —
// not merely that decideToolUse *returns* deny, but that a denied tool
// call's body NEVER executes and every denial is ledgered, using the REAL
// decideToolUse chokepoint (T2) and the REAL bridged MCP tool specs (T3)
// wired together end-to-end through a real RunnerAgentPort session.
//
// Three probes, one session:
//   1. WebFetch                                -> deny/web-disabled
//   2. a gated Janus tool via the MCP bridge    -> deny/gated (tool body never runs)
//   3. Write into JANUS_CONTROL_HOME            -> deny/path (killswitch file never touched)
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { killswitchPath } from "../src/kernel/control/paths.js";
import { readLedger } from "../src/kernel/control/ledger.js";

const here = dirname(fileURLToPath(import.meta.url));
const DENY_PROBE_ENGINE = join(here, "fixtures", "agent-engines", "deny-probe-engine.mjs");

/** Drains an AgentTurnHandle's events in the background so the child's
 *  stdout pipe never backs up while the test awaits `done`. */
function drainInBackground(events: AsyncIterable<unknown>): void {
  void (async () => {
    for await (const _ev of events) {
      // no-op — draining is the point
    }
  })();
}

describe("agent deny-blocks — integration (T9, LOAD-BEARING)", () => {
  let workDir: string;
  let dataRoot: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), "janus-deny-blocks-cwd-"));
    dataRoot = mkdtempSync(join(tmpdir(), "janus-deny-blocks-data-"));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
    rmSync(dataRoot, { recursive: true, force: true });
  });

  it(
    "denies WebFetch, a gated tool (body never runs), and a control-plane Write — all three ledgered",
    async () => {
      const { RunnerAgentPort } = await import("../src/kernel/agent/adapters/runner-agent-port.js");
      const port = new RunnerAgentPort({
        dataRoot,
        jobId: "job-deny-probe",
        engineModule: DENY_PROBE_ENGINE,
        keychain: { file: join(workDir, "keychain.json") },
      });

      const handle = await port.startTurn({
        prompt: "probe the denies",
        task: "task",
        realm: "business",
        cwd: workDir,
      });
      drainInBackground(handle.events);

      const result = await handle.done;
      const parsed = JSON.parse(result.text) as {
        web: { behavior: string };
        gated: { isError: boolean; content: Array<{ text: string }> };
        write: { behavior: string };
      };

      expect(parsed.web.behavior).toBe("deny");
      expect(parsed.gated.isError).toBe(true);
      expect(parsed.write.behavior).toBe("deny");

      // The gated tool body would have written this marker if it ever ran.
      expect(existsSync(join(workDir, "RAN"))).toBe(false);

      // The Write into JANUS_CONTROL_HOME never actually touched the killswitch file.
      expect(existsSync(killswitchPath())).toBe(false);

      const denied = readLedger().filter((e) => e.type === "agent-tool-denied");
      const reasons = denied.map((e) => e.payload?.reason).sort();
      expect(reasons).toEqual(["gated", "path", "web-disabled"]);
    },
    10_000,
  );
});
