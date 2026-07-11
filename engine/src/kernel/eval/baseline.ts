import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Baseline, EvalResult } from "./types.js";

const here = dirname(fileURLToPath(import.meta.url)); // engine/src/kernel/eval

/** Committed ratchet state lives at engine/eval/baseline.json (sibling of src/). */
export function defaultBaselinePath(): string {
  return resolve(here, "../../../eval/baseline.json");
}

export function loadBaseline(path: string): Baseline {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8")) as Baseline;
}

export function saveBaseline(path: string, results: EvalResult[]): void {
  const existing = loadBaseline(path);
  const merged: Baseline = { ...existing };
  for (const r of results) {
    merged[r.id] = Math.max(existing[r.id] ?? -Infinity, r.score);
  }
  writeSortedBaseline(path, merged);
}

/** An operator-only, explicit lowering of a recorded floor — the sole way a baseline score may drop. */
export interface RebaseEvent {
  operator: string;
  reason: string;
  now: string;
}

export function rebaseBaseline(
  path: string,
  id: string,
  score: number,
  event: RebaseEvent
): { previous: number | undefined; next: number } {
  if (event.reason.trim() === "") {
    throw new Error("rebaseBaseline: reason is required");
  }
  const existing = loadBaseline(path);
  if (!(id in existing)) {
    throw new Error(`rebaseBaseline: no existing baseline entry for id "${id}"`);
  }
  const previous = existing[id];
  const merged: Baseline = { ...existing, [id]: score };
  writeSortedBaseline(path, merged);
  return { previous, next: score };
}

function writeSortedBaseline(path: string, merged: Baseline): void {
  const sorted: Baseline = {};
  for (const id of Object.keys(merged).sort()) sorted[id] = merged[id];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(sorted, null, 2) + "\n");
}
