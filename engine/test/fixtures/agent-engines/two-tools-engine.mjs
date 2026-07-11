// engine/test/fixtures/agent-engines/two-tools-engine.mjs
//
// T8 fixture (second phase): proves decideToolUse is re-checked PER tool
// call inside the runner process, not cached for the turn. Calls the real
// decideToolUse (D4) once, emits a tool-decision event carrying toolUseId
// "call-1" so the parent test can detect the checkpoint, then blocks on an
// {"cmd":"interrupt"} stdin line (repurposed here purely as a fixture-local
// "proceed" signal — this fixture never calls session.interrupt(), it just
// reuses the one command shape runner-spec.ts defines) before making the
// second real decideToolUse call. The parent engages the killswitch between
// the two calls, so the second decision must independently observe it.
import { decideToolUse } from "../../../src/kernel/control/agent-guard.js";
import { DEFAULT_BUDGET } from "../../../src/kernel/control/budget.js";

export async function run(spec, emit, onCommand) {
  const ctx = {
    jobId: spec.jobId,
    realm: spec.realm,
    cwd: spec.cwd,
    writableRoots: spec.writableRoots,
    budget: DEFAULT_BUDGET,
    clock: () => new Date().toISOString(),
    counter: { toolCalls: 0 },
  };

  const first = decideToolUse("Read", { file_path: spec.cwd }, ctx);
  emit({
    kind: "tool-decision",
    tool: "Read",
    toolUseId: "call-1",
    decision: first.behavior,
    reason: first.behavior === "deny" ? first.message : "allowed",
  });

  await new Promise((resolve) => {
    onCommand((cmd) => {
      if (cmd.cmd === "interrupt") resolve();
    });
  });

  const second = decideToolUse("Read", { file_path: spec.cwd }, ctx);
  emit({
    kind: "tool-decision",
    tool: "Read",
    toolUseId: "call-2",
    decision: second.behavior,
    reason: second.behavior === "deny" ? second.message : "allowed",
  });

  return {
    text: JSON.stringify({ first, second }),
    stopReason: "end_turn",
    sessionId: "fixture-two-tools",
    numTurns: 2,
    permissionDenialCount: second.behavior === "deny" ? 1 : 0,
  };
}
