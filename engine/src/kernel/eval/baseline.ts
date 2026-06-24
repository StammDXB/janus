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
  const merged: Baseline = { ...loadBaseline(path) };
  for (const r of results) {
    merged[r.id] = r.score;
  }
  const sorted: Baseline = {};
  for (const id of Object.keys(merged).sort()) sorted[id] = merged[id];
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(sorted, null, 2) + "\n");
}
