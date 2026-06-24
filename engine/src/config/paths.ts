import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

/** Repo root = three levels up from engine/src/config. */
export function repoRoot(): string {
  return resolve(here, "../../..");
}

export function resolveDataRoot(opts?: { dataRoot?: string }): string {
  return resolve(process.env.JANUS_DATA ?? opts?.dataRoot ?? `${repoRoot()}/data`);
}

export function seedRoot(): string {
  return resolve(here, "../../seed");
}
