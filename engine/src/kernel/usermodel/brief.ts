// engine/src/kernel/usermodel/brief.ts
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now` is a param.
// Immutability: never mutates arrays/objects.
import { type Realm } from "../realm.js";
import { listOutbox } from "../control/outbox.js";
import { readUserModel } from "./model.js";
import { computeMetrics } from "../anticipation/metrics.js";

export interface BriefItem {
  kind: "prediction" | "tray";
  id: string;
  title: string;
  confidence?: number;
  outboxId?: string;
}

export interface Brief {
  readiness: number | null;
  items: BriefItem[];
}

export function buildBrief(
  dataRoot: string,
  realm: Realm,
  now: string,
  opts?: { minConfidence?: number; max?: number },
): Brief {
  const readiness = computeMetrics(dataRoot, now, { realm }).readiness;

  // Tray items: all draft outbox items — no cap
  const trayItems: BriefItem[] = listOutbox(dataRoot, realm)
    .filter((item) => item.status === "draft")
    .map((item) => ({ kind: "tray" as const, id: item.id, title: item.title, outboxId: item.id }));

  // Prediction items: filtered by minConfidence, sorted DESC by confidence, capped
  const minConfidence = opts?.minConfidence ?? 0.6;
  const max = opts?.max ?? 5;
  const predictionItems: BriefItem[] = readUserModel(dataRoot, realm).entries
    .filter((e) => e.section === "prediction" && e.confidence >= minConfidence)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, max)
    .map((e) => ({ kind: "prediction" as const, id: e.id, title: e.text, confidence: e.confidence }));

  return { readiness, items: [...trayItems, ...predictionItems] };
}
