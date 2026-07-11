// engine/test/agent-runner-keychain.test.ts
// TDD: written before runner.ts exported resolveRunnerKeychain.
//
// Isolated in its own file (mirrors control-keychain-argv.test.ts) so the
// hoisted node:child_process mock takes effect before ANY module in this
// file's graph — including runner.ts's dynamic `import("../control/keychain.js")`
// on the "mac" branch — ever touches the real `security` binary.
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("node:child_process", () => ({
  execFileSync: vi.fn(),
}));

import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolveRunnerKeychain } from "../src/kernel/agent/runner.js";
import { MacKeychain } from "../src/kernel/control/keychain.js";
import { FileKeychain } from "../src/kernel/control/file-keychain.js";

const mockExecFileSync = vi.mocked(execFileSync);

describe("resolveRunnerKeychain", () => {
  beforeEach(() => {
    mockExecFileSync.mockReset();
  });

  it("'mac' resolves to a MacKeychain (never touches the real security binary here)", async () => {
    const kc = await resolveRunnerKeychain("mac");
    expect(kc).toBeInstanceOf(MacKeychain);
    mockExecFileSync.mockReturnValue(Buffer.from("") as never);
    kc.setSecret("svc", "acct", "value");
    expect(mockExecFileSync).toHaveBeenCalledWith("security", expect.any(Array), expect.any(Object));
  });

  it("{file} resolves to a working FileKeychain when JANUS_CONTROL_HOME is set", async () => {
    // test/setup.ts's global beforeEach already sets JANUS_CONTROL_HOME.
    expect(process.env.JANUS_CONTROL_HOME).toBeTruthy();
    const dir = mkdtempSync(join(tmpdir(), "janus-runner-keychain-"));
    try {
      const path = join(dir, "kc.json");
      const kc = await resolveRunnerKeychain({ file: path });
      expect(kc).toBeInstanceOf(FileKeychain);
      kc.setSecret("svc", "acct", "s3cr3t");
      expect(kc.getSecret("svc", "acct")).toBe("s3cr3t");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("{file} is refused (fail closed) when JANUS_CONTROL_HOME is unset", async () => {
    const prev = process.env.JANUS_CONTROL_HOME;
    delete process.env.JANUS_CONTROL_HOME;
    try {
      await expect(resolveRunnerKeychain({ file: "/tmp/whatever.json" })).rejects.toThrow(
        /JANUS_CONTROL_HOME/,
      );
    } finally {
      if (prev) process.env.JANUS_CONTROL_HOME = prev;
    }
  });
});
