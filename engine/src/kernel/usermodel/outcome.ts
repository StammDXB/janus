import { type Realm } from "../realm.js";
import { recordOutcome, ANTICIPATION_PREPARED } from "../anticipation/events.js";
import { readLedger } from "../control/ledger.js";

export function recordApprovalOutcome(
  dataRoot: string,
  realm: Realm,
  outboxId: string,
  now: string,
): string | null {
  const entries = readLedger(dataRoot);
  const match = entries
    .filter(
      (e) =>
        e.type === ANTICIPATION_PREPARED &&
        e.payload?.realm === realm &&
        e.payload?.outboxId === outboxId,
    )
    .at(-1);

  if (!match) return null;

  const preparedAt = (match.payload?.preparedAt as string | undefined) ?? match.ts;
  const leadMs = Math.max(0, Date.parse(now) - Date.parse(preparedAt));
  const predictionId = match.payload?.predictionId as string | undefined;
  if (!predictionId) return null;

  recordOutcome(dataRoot, { predictionId, realm, ready: true, verdict: "accepted", leadMs }, now);
  return predictionId;
}

export function recordManualOutcome(
  dataRoot: string,
  realm: Realm,
  o: {
    predictionId?: string;
    ready: boolean;
    verdict: "accepted" | "edited" | "ignored";
    leadMs?: number;
  },
  now: string,
): void {
  recordOutcome(
    dataRoot,
    { predictionId: o.predictionId, realm, ready: o.ready, verdict: o.verdict, leadMs: o.leadMs },
    now,
  );
}
