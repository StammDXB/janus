// engine/src/kernel/memory/calibration.ts
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { MemoryType, Provenance } from "./record.js";
import type { Realm } from "../realm.js";
import type { Scorer } from "./scorer.js";

const here = dirname(fileURLToPath(import.meta.url)); // engine/src/kernel/memory

const LOW_BAND_MAX = 4;
const HIGH_BAND_MIN = 7;

export interface CalibrationItem {
  body: string;
  mtype: MemoryType;
  provenance: Provenance;
  realm: Realm;
  band: "low" | "high";
}

/** Committed calibration fixture lives at engine/eval/scorer-calibration.json (sibling of src/). */
export function defaultCalibrationFixturePath(): string {
  return resolve(here, "../../../eval/scorer-calibration.json");
}

export function loadCalibrationFixture(path?: string): CalibrationItem[] {
  const fixturePath = path ?? defaultCalibrationFixturePath();
  return JSON.parse(readFileSync(fixturePath, "utf8")) as CalibrationItem[];
}

export function agrees(score: number, band: "low" | "high"): boolean {
  return band === "low" ? score <= LOW_BAND_MAX : score >= HIGH_BAND_MIN;
}

export async function runScorerCalibration(
  scorer: Scorer,
  items: CalibrationItem[],
): Promise<{ agreement: number; misses: string[] }> {
  const misses: string[] = [];
  let agreeCount = 0;

  for (const item of items) {
    const score = await scorer.score(item);
    if (agrees(score, item.band)) {
      agreeCount += 1;
    } else {
      misses.push(item.body);
    }
  }

  return { agreement: items.length === 0 ? 0 : agreeCount / items.length, misses };
}
