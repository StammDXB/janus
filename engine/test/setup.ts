// engine/test/setup.ts
// Global vitest setup: every test gets a fresh, isolated control-plane home
// so that NO test or eval fixture can ever read/write the real ~/.janus/control.
import { beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setLedgerKeychain } from "../src/kernel/control/ledger.js";
// keychain.ts is imported dynamically INSIDE beforeEach below, not statically
// here. A static top-level import in this global setup file would load
// keychain.ts's `import { execFileSync } from "node:child_process"` before a
// test file's own `vi.mock("node:child_process", ...)` (hoisted to the top
// of that file) has been registered — permanently capturing the REAL
// execFileSync inside keychain.ts for that test file's module graph and
// silently defeating the mock (control-keychain-argv.test.ts would then hit
// the actual macOS Keychain). Deferring the import to inside the hook runs it
// at test-execution time, after the test file's hoisted mock is already live.

let currentControlHome: string | undefined;

beforeEach(async () => {
  currentControlHome = mkdtempSync(join(tmpdir(), "janus-ctrl-"));
  process.env.JANUS_CONTROL_HOME = currentControlHome;
  // Ledger HMAC anchor (Task 10): a fresh in-memory keychain per test so no
  // test can ever touch the real macOS Keychain, and the HMAC key never
  // leaks across tests.
  const { InMemoryKeychain } = await import("../src/kernel/control/keychain.js");
  setLedgerKeychain(new InMemoryKeychain());
});

afterEach(() => {
  if (currentControlHome) {
    rmSync(currentControlHome, { recursive: true, force: true });
  }
  currentControlHome = undefined;
  delete process.env.JANUS_CONTROL_HOME;
  setLedgerKeychain(null);
});
