// engine/test/fixtures/agent-engines/interrupt-echo-engine.mjs
//
// Fixture proving the runner wires parent->runner stdin commands through to
// the engine's onCommand callback (D2 IPC). Waits for an {"cmd":"interrupt"}
// line before finishing, so the test can assert the wiring round-trips.
export async function run(spec, emit, onCommand) {
  emit({ kind: "session-start", sessionId: "fixture-sess-2", model: spec.model });
  const interrupted = await new Promise((resolve) => {
    onCommand((cmd) => {
      if (cmd.cmd === "interrupt") resolve(true);
    });
  });
  emit({
    kind: "turn-done",
    stopReason: interrupted ? "interrupted" : "end_turn",
    numTurns: 1,
  });
  return {
    text: "",
    stopReason: interrupted ? "interrupted" : "end_turn",
    sessionId: "fixture-sess-2",
    numTurns: 1,
    permissionDenialCount: 0,
  };
}
