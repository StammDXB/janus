import type { CompleteRequest, CompleteResult, LLMPort } from "./port.js";
import type { ModelPolicy } from "./policy.js";
import type { Realm } from "../realm.js";
import { PersonalRealmCloudWallError } from "./realm-guard.js";

// A pinned task class (e.g. "audit") must always be served by its policy-pinned
// model and must NEVER fall through the realm guard's local-model diversion —
// a local model is not the auditor. In the business realm a pinned task reaches
// `cloud` directly (bypassing the realm guard's local-model escape hatch, never
// governance); in the personal realm it fails closed with the same
// PersonalRealmCloudWallError the realm guard itself throws. Everything else
// goes through `inner` (the realm-guarded chain) unchanged.
export function makePinGuard(args: {
  policy: ModelPolicy;
  realmOf: () => Realm;
  cloud: LLMPort;
  inner: LLMPort;
}): LLMPort {
  const { policy, realmOf, cloud, inner } = args;
  return {
    async complete(req: CompleteRequest): Promise<CompleteResult> {
      const pinned = req.task ? policy.classes[req.task]?.pinned : undefined;
      if (!pinned) return inner.complete(req);
      if (realmOf() === "personal") throw new PersonalRealmCloudWallError();
      return cloud.complete(req);
    },
  };
}
