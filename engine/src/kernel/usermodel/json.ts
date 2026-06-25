// engine/src/kernel/usermodel/json.ts
// Shared defensive JSON-array parser — NEVER throws, returns plain objects only.
// Kernel purity: no Date.now() / Math.random() / argless new Date()

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function extractObjects(parsed: unknown): Record<string, unknown>[] {
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isPlainObject);
}

/**
 * Parse a string that should contain a JSON array of objects.
 * Strategy:
 *   1. Try JSON.parse(text.trim()) — if it's an array, return object elements.
 *   2. Regex-extract the first [...] block (handles ```json fences and prose).
 *   3. Any failure → return [].
 */
export function parseObjectArray(text: string): Record<string, unknown>[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  // Strategy 1: direct parse
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return extractObjects(parsed);
  } catch {
    // fall through to strategy 2
  }

  // Strategy 2: extract first [...] block (first [ to last ])
  const match = trimmed.match(/\[[\s\S]*\]/);
  if (!match) return [];

  try {
    const parsed: unknown = JSON.parse(match[0]);
    if (Array.isArray(parsed)) return extractObjects(parsed);
  } catch {
    // fall through
  }

  return [];
}
