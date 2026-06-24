import { PersonalRealmCloudWallError } from "../kernel/model/realm-guard.js";

export function formatCliError(err: unknown): string {
  if (err instanceof PersonalRealmCloudWallError) {
    return [
      "Personal realm is cloud-walled — no model calls are made.",
      "Your storage and recall still work offline.",
      "To use the personal realm, configure a local model first (janus config set localModel <path>).",
    ].join("\n");
  }
  return `error: ${err instanceof Error ? err.message : String(err)}`;
}
