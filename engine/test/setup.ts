// engine/test/setup.ts
// Global vitest setup: every test gets a fresh, isolated control-plane home
// so that NO test or eval fixture can ever read/write the real ~/.janus/control.
import { beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let currentControlHome: string | undefined;

beforeEach(() => {
  currentControlHome = mkdtempSync(join(tmpdir(), "janus-ctrl-"));
  process.env.JANUS_CONTROL_HOME = currentControlHome;
});

afterEach(() => {
  if (currentControlHome) {
    rmSync(currentControlHome, { recursive: true, force: true });
  }
  currentControlHome = undefined;
  delete process.env.JANUS_CONTROL_HOME;
});
