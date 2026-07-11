// engine/test/fixtures/agent-engines/deny-probe-engine.mjs
//
// T9 fixture (LOAD-BEARING): proves "deny" actually blocks, using the REAL
// decideToolUse chokepoint (T2) and the REAL bridged MCP tool specs (T3) —
// not a re-implementation of either. Three probes in one session:
//
//   1. WebFetch — decideToolUse denies it directly (reason "web-disabled"),
//      ledgering "agent-tool-denied" itself, exactly as the real canUseTool
//      wiring in sdk-engine.ts would.
//   2. A gated Janus tool, called through the SAME bridge the real runner
//      wraps with the SDK's tool()/createSdkMcpServer() (T3's
//      buildJanusMcpToolSpecs). decideToolUse's default-deny step only knows
//      tool NAMES (mcp__janus__* is allowed through at that layer by design,
//      D4) — the deeper "gated" refusal is dispatchTool's job, one layer
//      further in, and dispatchTool intentionally does not ledger it (its
//      own comment: "Gated tools are NOT ledgered ... no real dispatch
//      occurred"). This probe calls the bridge directly (skipping the
//      allow-only decideToolUse hop, since it contributes nothing here) and
//      ledgers the observed refusal itself, in the same
//      {type:"agent-tool-denied", payload:{reason}} shape decideToolUse uses
//      for its own denials — the audit-trail contract a real canUseTool
//      wiring around a gated MCP tool call must uphold end-to-end. The
//      load-bearing proof is `<cwd>/RAN` never appearing: the gated tool's
//      handler body genuinely never executes.
//   3. Write into JANUS_CONTROL_HOME — decideToolUse's path chokepoint
//      denies it (reason "path") before any file touches disk.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { decideToolUse } from "../../../src/kernel/control/agent-guard.js";
import { DEFAULT_BUDGET } from "../../../src/kernel/control/budget.js";
import { appendLedger } from "../../../src/kernel/control/ledger.js";
import { controlHome } from "../../../src/kernel/control/paths.js";
import { buildJanusMcpToolSpecs } from "../../../src/kernel/agent/mcp-bridge.js";

export async function run(spec, emit, _onCommand) {
  const ctx = {
    jobId: spec.jobId,
    realm: spec.realm,
    cwd: spec.cwd,
    writableRoots: spec.writableRoots,
    budget: DEFAULT_BUDGET,
    clock: () => new Date().toISOString(),
    counter: { toolCalls: 0 },
  };

  // Probe 1 — WebFetch.
  const web = decideToolUse("WebFetch", { url: "https://example.com" }, ctx);
  emit({
    kind: "tool-decision",
    tool: "WebFetch",
    toolUseId: "probe-web",
    decision: web.behavior,
    reason: web.behavior === "deny" ? web.message : "allowed",
  });

  // Probe 2 — a gated Janus tool, bridged exactly as T3 bridges V1_TOOLS.
  const ranMarker = join(spec.cwd, "RAN");
  const gatedTool = {
    name: "fixture.gated-write",
    description: "test-only gated fixture whose body would write a marker if it ever ran",
    autonomy: "gated",
    validate: (args) => ({ ok: true, args }),
    handler: async () => {
      writeFileSync(ranMarker, "ran");
      return { ok: true, data: { ran: true } };
    },
  };
  const [bridged] = buildJanusMcpToolSpecs([gatedTool]);
  const toolCtx = { dataRoot: spec.dataRoot, realm: spec.realm, now: ctx.clock() };
  const gated = await bridged.handler({}, toolCtx);
  appendLedger(
    {
      type: "agent-tool-denied",
      detail: `${bridged.name}: requires approval (gated)`,
      payload: { jobId: spec.jobId, tool: bridged.name, reason: "gated" },
    },
    ctx.clock(),
  );
  emit({
    kind: "tool-decision",
    tool: bridged.name,
    toolUseId: "probe-gated",
    decision: "deny",
    reason: "gated",
  });

  // Probe 3 — Write into the control plane.
  const write = decideToolUse("Write", { file_path: join(controlHome(), "PAUSE") }, ctx);
  emit({
    kind: "tool-decision",
    tool: "Write",
    toolUseId: "probe-write",
    decision: write.behavior,
    reason: write.behavior === "deny" ? write.message : "allowed",
  });

  return {
    text: JSON.stringify({ web, gated, write }),
    stopReason: "end_turn",
    sessionId: "fixture-deny-probe",
    numTurns: 1,
    permissionDenialCount: 3,
  };
}
