// engine/test/fixtures/agent-engines/sleeping-engine.mjs
//
// T8 fixture: the "bash-analogue" proof that a hard pause kills the WHOLE
// process tree, not just the runner. Spawns `sleep 300` WITHOUT `detached`,
// so it stays inside the runner's own process group (the runner itself was
// spawned with {detached:true} by RunnerAgentPort, making it the leader of a
// fresh group) — exactly like a real tool subprocess (e.g. a Bash tool call)
// would. Writes the sleep child's pid to <cwd>/sleep.pid so the parent test
// can poll it, emits a tool-request event, then awaits the sleep child.
// That await is expected to never settle normally: the whole group gets
// SIGKILLed by the registry's killswitch watcher before `sleep 300` exits on
// its own, which is precisely the behavior this fixture exists to prove.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export async function run(spec, emit, _onCommand) {
  const child = spawn("sleep", ["300"]);
  writeFileSync(join(spec.cwd, "sleep.pid"), String(child.pid));

  emit({
    kind: "tool-request",
    tool: "Bash",
    toolUseId: "sleep-1",
    inputSummary: "sleep 300",
  });

  await new Promise((resolve) => {
    child.on("exit", resolve);
    child.on("error", resolve);
  });

  return {
    text: "",
    stopReason: "end_turn",
    sessionId: "fixture-sleep",
    numTurns: 1,
    permissionDenialCount: 0,
  };
}
