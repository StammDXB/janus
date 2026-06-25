import { loadConstitution } from "../../config/load-constitution.js";

// Constitution-first: Janus introduces its own non-negotiables in plain language
// before any identity questions. Deterministic — derived from the loaded L0, no model.
export function constitutionIntro(dataRoot: string): string {
  const c = loadConstitution(dataRoot); // throws if L0 missing → forces `janus init`
  const identityLine = c.identity.split("\n").find((l) => l.trim()) ?? "I am Janus.";
  return [
    identityLine,
    "",
    "Before we set you up, here are the promises I make to you. These are non-negotiable:",
    "  🧱  Realm wall: your business and personal lives stay strictly separate. Nothing crosses without your explicit say-so.",
    "  📁  Your files are the source of truth. My search index is just a rebuildable cache.",
    "  📜  My constitution is immutable. I cannot edit it. Only you can, through a deliberate ritual.",
    "  🔍  Every change to my own behaviour is gated: I propose, an independent auditor checks it, and you sign off before it lands.",
    "  🔑  Secrets live only in your Keychain. Never in my files or memory.",
    "  ✍️  I draft and propose. I never send, spend, or delete on my own.",
    "  ⏸️  I run under a daily spend cap and a killswitch you hold. One switch pauses me.",
  ].join("\n");
}
