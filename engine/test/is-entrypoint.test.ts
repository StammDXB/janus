// janus/engine/test/is-entrypoint.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isEntrypoint } from "../src/cli/is-entrypoint.js";

describe("isEntrypoint", () => {
  let dir: string;
  beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), "janus-ep-"))); });

  it("is true when argv path and import.meta.url point at the same real file", () => {
    const file = join(dir, "janus.js");
    writeFileSync(file, "// cli");
    expect(isEntrypoint(pathToFileURL(file).href, file)).toBe(true);
  });

  it("is true when argv reaches the file through a symlink (the /tmp -> /private/tmp class of bug)", () => {
    const real = join(dir, "real-cli.js");
    writeFileSync(real, "// cli");
    const link = join(dir, "link-cli.js");
    symlinkSync(real, link);
    // import.meta.url resolves to the real file; argv was the symlink path
    expect(isEntrypoint(pathToFileURL(real).href, link)).toBe(true);
  });

  it("is false when argv path is undefined", () => {
    const file = join(dir, "janus.js");
    writeFileSync(file, "// cli");
    expect(isEntrypoint(pathToFileURL(file).href, undefined)).toBe(false);
  });

  it("is false when argv points at a different file (imported, not invoked)", () => {
    const a = join(dir, "a.js");
    const b = join(dir, "b.js");
    writeFileSync(a, "// a");
    writeFileSync(b, "// b");
    expect(isEntrypoint(pathToFileURL(a).href, b)).toBe(false);
  });

  it("is false (no throw) when argv path does not exist", () => {
    const file = join(dir, "janus.js");
    writeFileSync(file, "// cli");
    expect(isEntrypoint(pathToFileURL(file).href, join(dir, "missing.js"))).toBe(false);
  });
});
