import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

function read(dataRoot: string, name: string): string {
  const path = join(dataRoot, "constitution", name);
  if (!existsSync(path)) {
    throw new Error(`Janus L0 missing: ${name} (expected at ${path}). Run \`janus init\`.`);
  }
  return readFileSync(path, "utf8");
}

function readOptional(dataRoot: string, name: string): string {
  const path = join(dataRoot, "constitution", name);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function loadConstitution(dataRoot: string) {
  return {
    constitution: read(dataRoot, "constitution.md"),
    identity: read(dataRoot, "identity.md"),
    values: read(dataRoot, "values.md"),
    operatingRules: readOptional(dataRoot, "operating-rules.md"),
  };
}
