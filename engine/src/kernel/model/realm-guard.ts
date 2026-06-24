import type { CompleteRequest, CompleteResult, LLMPort } from "./port.js";
import type { Realm } from "../realm.js";

export class PersonalRealmCloudWallError extends Error {
  constructor() {
    super(
      "Personal realm is cloud-walled: personal content must not transit the cloud model. " +
        "This operation needs a model and no local model is configured yet.",
    );
    this.name = "PersonalRealmCloudWallError";
  }
}

// Fail-closed realm wall at the model seam. The realm is read on every call via
// `realmOf()` so an in-session realm switch (chat /realm) cannot escape the wall.
export function makeRealmModelGuard(args: {
  inner: LLMPort;
  realmOf: () => Realm;
  localModel?: LLMPort;
}): LLMPort {
  const { inner, realmOf, localModel } = args;
  return {
    async complete(req: CompleteRequest): Promise<CompleteResult> {
      if (realmOf() === "personal") {
        if (localModel) return localModel.complete(req);
        throw new PersonalRealmCloudWallError();
      }
      return inner.complete(req);
    },
  };
}
