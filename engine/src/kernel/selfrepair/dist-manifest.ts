// engine/src/kernel/selfrepair/dist-manifest.ts
//
// Order-stable, content-sensitive hash of a built `dist/` tree (§1.3 of the
// self-repair plan). Three call sites must all agree on what "this dist" IS:
// the panel's GET /api/health, reload.ts's pre-swap snapshot + self-confirm
// comparison, and the boot shim's steady-state corruption check. The shim
// (engine/boot/shim.mjs) is dependency-free by design and cannot import this
// compiled module, so it carries its OWN inlined copy of the exact same
// algorithm — sorted relative paths, sha256 over path+NUL+content+NUL — and
// the two must be kept in lockstep by hand. Deliberate, documented
// duplication; not an oversight.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const abs = join(d, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.isFile()) out.push(abs);
    }
  };
  walk(dir);
  return out;
}

// Empty string for an absent dist dir (never throws) — callers treat "" as
// "nothing built yet", a legitimate steady state before the first reload.
export function distManifestHash(distDir: string): string {
  if (!existsSync(distDir)) return "";
  const files = listFiles(distDir).sort();
  const hash = createHash("sha256");
  for (const abs of files) {
    hash.update(relative(distDir, abs).replace(/\\/g, "/"));
    hash.update("\0");
    hash.update(readFileSync(abs));
    hash.update("\0");
  }
  return hash.digest("hex");
}
