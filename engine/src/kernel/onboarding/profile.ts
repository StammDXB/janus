import { mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { type Realm, realmPaths, assertNoCrossRealm } from "../realm.js";
import { containsSecret } from "../memory/gate.js";

function assertNoSecret(text: string): void {
  if (containsSecret(text)) throw new Error("secret detected in onboarding input — secrets belong in Keychain, not files");
}

export interface UserAnswers {
  role: string; goals: string; communicationStyle: string;
  boundaries: string; doneMeans: string; wellDoneMeans: string;
}
export interface PersonaInput { style: string; register: string; }

function writeFoundation(dataRoot: string, realm: Realm, name: string, content: string): string {
  const dir = realmPaths(dataRoot, realm).foundation;
  assertNoCrossRealm(dir, realm, dataRoot);
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, content, "utf8");
  return p;
}

export function writeUserProfile(dataRoot: string, realm: Realm, a: UserAnswers, now: string): string {
  assertNoSecret([a.role, a.goals, a.communicationStyle, a.boundaries, a.doneMeans, a.wellDoneMeans].join("\n"));
  const content = [
    "---", `realm: ${realm}`, `created: ${now}`, "provenance: operator-stated", "---",
    `# ${realm} — operator profile`, "",
    `## Role`, a.role, "",
    `## Goals`, a.goals, "",
    `## Communication style`, a.communicationStyle, "",
    `## Boundaries`, a.boundaries, "",
    `## "Done" means`, a.doneMeans, "",
    `## "Well done" means`, a.wellDoneMeans, "",
  ].join("\n");
  return writeFoundation(dataRoot, realm, "USER.md", content);
}

export function writePersona(dataRoot: string, realm: Realm, persona: PersonaInput, now: string): string {
  assertNoSecret([persona.style, persona.register].join("\n"));
  const content = [
    "---", `realm: ${realm}`, `created: ${now}`, "provenance: operator-stated", "kind: persona", "---",
    `# ${realm} — persona (evolvable; NOT the constitution)`, "",
    `## Style`, persona.style, "",
    `## Register`, persona.register, "",
  ].join("\n");
  return writeFoundation(dataRoot, realm, "persona.md", content);
}

const FOUNDATION_MAX_CHARS = 2000;
const FOUNDATION_TRUNCATION_SUFFIX = "…(truncated)";

export function readFoundation(dataRoot: string, realm: Realm): { name: string; content: string }[] {
  const dir = realmPaths(dataRoot, realm).foundation;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((name) => {
      const raw = readFileSync(join(dir, name), "utf8");
      const content = raw.length > FOUNDATION_MAX_CHARS
        ? raw.slice(0, FOUNDATION_MAX_CHARS) + FOUNDATION_TRUNCATION_SUFFIX
        : raw;
      return { name, content };
    });
}
