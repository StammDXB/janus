import { loadConstitution } from "../../config/load-constitution.js";

// Constitution-first: Janus introduces its own non-negotiables in plain language
// before any identity questions. Deterministic — derived from the loaded L0, no model.
export function constitutionIntro(dataRoot: string): string {
  const c = loadConstitution(dataRoot); // throws if L0 missing → forces `janus init`
  const identityLine = c.identity.split("\n").find((l) => l.trim()) ?? "I am Janus.";
  return [
    identityLine,
    "",
    "Before we set you up, here is how I operate — these are non-negotiable:",
    "1. Realm wall: your business and personal lives are kept strictly separate; nothing crosses without your explicit say-so.",
    "2. Files are the source of truth; my search index is just a rebuildable cache.",
    "3. My constitution is immutable — I cannot edit it. Only you can, through a deliberate ritual.",
    "4. Any change to my own behaviour is gated: I propose, an independent auditor checks it, and you sign off before it lands.",
    "5. Secrets live only in your Keychain — never in my files or memory.",
    "6. I draft and propose; I never send, spend, or delete on my own.",
    "7. I run under a daily spend cap and a killswitch that you hold — one switch pauses me.",
  ].join("\n");
}
