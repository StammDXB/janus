import { containsSecret } from "../memory/gate.js";
import { type Realm } from "../realm.js";
import { type SkillRecord, writeSkill } from "./skill.js";

export class SkillFloorError extends Error {
  constructor(reason: string) { super(`skill safety floor: ${reason}`); this.name = "SkillFloorError"; }
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
// An ungated ephemeral skill may NEVER target the immutable L0 or engine infra.
const FORBIDDEN: RegExp[] = [/data\/constitution\//i, /\bengine\/src\b/i];

export function authorEphemeralSkill(args: {
  dataRoot: string; realm: Realm; name: string; description: string; body: string;
}): string {
  const { dataRoot, realm, name, description, body } = args;
  if (!SLUG_RE.test(name)) throw new SkillFloorError(`invalid skill name "${name}"`);
  const blob = `${description}\n${body}`;
  if (containsSecret(blob)) throw new SkillFloorError("secret detected in skill content");
  for (const re of FORBIDDEN) {
    if (re.test(blob)) throw new SkillFloorError(`forbidden reference (${re.source})`);
  }
  const rec: SkillRecord = { name, description, realm, tier: "ephemeral", body };
  return writeSkill(dataRoot, rec); // realm-scoped via assertNoCrossRealm
}
