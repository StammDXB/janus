import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * True when this module was run directly as the CLI entrypoint, rather than
 * imported (by tests, or by another module).
 *
 * Compares the module's own URL against the invoked argv path by resolving
 * BOTH to canonical real paths. A naive `import.meta.url === \`file://${argv1}\``
 * check breaks whenever the invocation path differs from the realpath, e.g. a
 * symlinked path component (macOS `/tmp` -> `/private/tmp`, a symlinked install
 * dir or $HOME) or a path needing URL encoding. Resolving real paths on both
 * sides makes the check robust.
 */
export function isEntrypoint(importMetaUrl: string, argvPath: string | undefined): boolean {
  if (!argvPath) return false;
  try {
    return realpathSync(fileURLToPath(importMetaUrl)) === realpathSync(argvPath);
  } catch {
    return false;
  }
}
