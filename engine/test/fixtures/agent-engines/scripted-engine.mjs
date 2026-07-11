// engine/test/fixtures/agent-engines/scripted-engine.mjs
//
// TDD fixture (T5): a deterministic AgentEngineModule used as
// spec.engineModule by agent-runner.test.ts. Emits a scripted sequence of
// AgentEvents and resolves with a scripted AgentTurnResult -- proves the
// runner's IPC plumbing (spec load -> engine.run -> event/done emission)
// end-to-end without ever touching a real model or the SDK.
export async function run(spec, emit, _onCommand) {
  emit({ kind: "session-start", sessionId: "fixture-sess", model: spec.model });
  // Small delay so the process stays alive long enough for the parent test
  // to observe its process-group leadership (pgid === pid) before it exits.
  await new Promise((resolve) => setTimeout(resolve, 150));
  emit({ kind: "text-delta", text: "hi" });
  emit({ kind: "turn-done", stopReason: "end_turn", numTurns: 1 });
  return {
    text: "hi",
    stopReason: "end_turn",
    sessionId: "fixture-sess",
    numTurns: 1,
    permissionDenialCount: 0,
  };
}
