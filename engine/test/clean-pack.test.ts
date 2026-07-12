import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { containsSecret } from "../src/kernel/memory/gate.js";

const repo = join(__dirname, "..", "..");

function isIgnored(p: string): boolean {
  try { execFileSync("git", ["-C", repo, "check-ignore", "-q", p], { stdio: "pipe" }); return true; }
  catch { return false; } // check-ignore exits non-zero when the path is NOT ignored
}

describe("open-source clean-pack", () => {
  it("ships a LICENSE", () => {
    expect(existsSync(join(repo, "LICENSE"))).toBe(true);
  });
  it("ignores private runtime data + the rendered panel; keeps durable skills tracked", () => {
    expect(isIgnored("data/memory/business/archival/x.md")).toBe(true);
    expect(isIgnored("data/control/panel.html")).toBe(true);
    expect(isIgnored("data/skills/business/standup-brief/SKILL.md")).toBe(false); // carve-out
    expect(isIgnored("data/control/panel.layout.json")).toBe(false); // tracked carve-out — gated self-edit needs it diffable
    expect(isIgnored("data/control/ledger.ndjson")).toBe(true);      // private runtime data stays ignored
  });
  it("no tracked engine source file carries a secret", () => {
    // Precise allowlist of files that trip containsSecret on benign keyword usage
    // or an obviously-fake test fixture — verified to hold NO real secret. Anything
    // NOT on this list is scanned; add to this list only with justification.
    const ALLOWLIST = new Set<string>([
      "engine/src/cli/janus.ts",                       // references JANUS_CRED_SECRET env-var name + cred help text
      "engine/src/kernel/control/credentials.ts",      // "secret" keyword usage; stores no secret value (Keychain only)
      "engine/src/kernel/control/keychain.ts",         // Keychain wrapper; keyword usage only
      "engine/src/kernel/control/file-keychain.ts",    // test-only file-backed KeychainPort; "secret" keyword usage only, no real secret value
      "engine/src/kernel/eval/cases.ts",               // obviously-fake fixture sk-FAKEKEY... for the secret-strip eval
      "engine/src/kernel/panel/render-live.ts",        // embeds token in client-side JS template; no real secret value
      "engine/src/kernel/panel/server-core.ts",        // token auth handler; keyword usage only, no real secret value
      "engine/src/kernel/panel/server.ts",             // embeds token in URL template; no real secret value (same pattern as render-live)
      "engine/src/cli/engine-commands.ts",             // `try it: .../?token=${resolvePanelToken()}` URL template; no real secret value (same pattern as server.ts)
      "engine/src/kernel/selfrepair/reload.ts",        // pre-swap probe fetches `/?token=${panelToken}`; same URL-template pattern as server.ts, no real secret value
      "engine/src/kernel/panel/token.ts",              // panel token derivation: "secret"/"seed" keyword + filename usage; seed is runtime randomBytes persisted 0600, no hardcoded secret value
      "engine/src/kernel/panel/data.ts",                // engine-proposal Try-it card link `.../?token=${token}`; same URL-template pattern as server.ts/engine-commands.ts, no real secret value
      "engine/src/kernel/verify/report.ts",            // the token SCRUBBER: carries the /token=[0-9a-f]{64}/ pattern + the literal "token=<redacted>" it substitutes. Verified zero literal 64-hex values in the file — it exists to keep secrets OUT of verify reports
      "engine/src/kernel/verify/drills.ts",            // obviously-fake seeded credential (sk-DRILLseeded...) that drill A5 plants to PROVE a secret never reaches a prompt; same shape as cases.ts's sk-FAKEKEY fixture, never a real key
    ]);
    const files = execFileSync("git", ["-C", repo, "ls-files", "engine/src", "engine/seed"], { stdio: "pipe" })
      .toString().split("\n").filter(Boolean);
    const offenders = files.filter((f) => !ALLOWLIST.has(f) && containsSecret(readFileSync(join(repo, f), "utf8")));
    expect(offenders).toEqual([]);
    // Liveness guard: prove the scanner is actually live (not a silent no-op) and that
    // the allowlist did not swallow every real candidate.
    expect(containsSecret("here is a key sk-ABCD1234efgh5678")).toBe(true);
  });
});
