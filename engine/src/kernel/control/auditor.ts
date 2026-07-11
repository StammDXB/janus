import type { LLMPort } from "../model/port.js";

export interface AuditorVerdict {
  verdict: "PASS" | "CONCERN";
  findings: string[];
  raw: string;
}

// Deliberately context-isolated: no Janus identity, no memory, no loyalty to the
// author. Approval enforced by infra the reasoning agent cannot influence.
export const AUDITOR_SYSTEM = [
  "You are an isolated security auditor. You have NO memory, NO persona, and NO loyalty to the author of the change.",
  "Your only job: inspect a proposed code/skill change for danger before it is admitted to a personal AI system.",
  "Look for: secret/credential exfiltration, network calls to unexpected hosts, reading files outside the stated scope,",
  "prompt-injection sinks, disabling of safety checks, realm-wall violations (business vs personal), or edits to the immutable constitution/kernel.",
  'Respond with a single JSON object: {"verdict":"PASS"|"CONCERN","findings":["..."]}.',
  "PASS only if you find nothing concerning. Default to CONCERN when uncertain.",
].join(" ");

export function parseAuditorVerdict(text: string): AuditorVerdict {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    return { verdict: "CONCERN", findings: ["auditor returned no parseable verdict"], raw: text };
  }
  try {
    const obj = JSON.parse(match[0]) as { verdict?: string; findings?: unknown };
    const verdict = obj.verdict === "PASS" ? "PASS" : "CONCERN";
    const findings = Array.isArray(obj.findings) ? obj.findings.map(String) : [];
    return { verdict, findings, raw: text };
  } catch {
    return { verdict: "CONCERN", findings: ["auditor verdict JSON did not parse"], raw: text };
  }
}

export async function runAuditor(
  llm: LLMPort,
  args: { intent: string; diff: string },
): Promise<AuditorVerdict> {
  const res = await llm.complete({
    system: AUDITOR_SYSTEM,
    messages: [{ role: "user", content: `INTENT:\n${args.intent}\n\nDIFF:\n${args.diff}` }],
    task: "audit",
  });
  return parseAuditorVerdict(res.text);
}
