// Mirrors the robust multi-block extraction pattern from engine/src/kernel/eval/judge.ts.
// Find ALL fenced ```json ... ``` blocks, parse each, return the LAST one that has a
// top-level string `tool`. A stray or malformed block never throws.

const FENCED_JSON_RE = /```json\s*([\s\S]*?)```/g;

export function parseToolRequest(
  completionText: string,
): { tool: string; args: unknown } | null {
  const blocks = [...completionText.matchAll(FENCED_JSON_RE)].map((m) => m[1]);
  if (blocks.length === 0) return null;

  // Walk in reverse so the LAST valid block wins.
  for (let i = blocks.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(blocks[i]) as Record<string, unknown>;
      if (typeof parsed !== "object" || parsed === null) continue;
      if (typeof parsed.tool !== "string") continue;
      return { tool: parsed.tool, args: parsed.args ?? {} };
    } catch {
      // malformed JSON — skip this block, never throw
    }
  }
  return null;
}
