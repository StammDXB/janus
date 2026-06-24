/**
 * MacKeychain argv safety test.
 *
 * Verifies that MacKeychain builds the correct `security` argv for each
 * operation WITHOUT touching the real macOS Keychain. Key assertions:
 *
 *   setSecret    — service (-s) and account (-a) present; secret passed as
 *                  the discrete -w argv element (safe execFileSync idiom,
 *                  NOT shell-interpolated).
 *   getSecret    — service and account present; secret never appears in argv
 *                  (the `-w` flag alone causes `security` to print the value).
 *   deleteSecret — service and account present; no secret-value arg ever.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Module-level mock so execFileSync is configurable for spyOn.
vi.mock("node:child_process", () => ({
  execFileSync: vi.fn(),
}));

// Import after mock registration so the module gets the mocked version.
import { execFileSync } from "node:child_process";
import { MacKeychain } from "../src/kernel/control/keychain.js";

const mockExecFileSync = vi.mocked(execFileSync);

describe("MacKeychain argv", () => {
  beforeEach(() => {
    mockExecFileSync.mockReset();
  });

  it("setSecret: calls security add-generic-password with correct argv", () => {
    mockExecFileSync.mockReturnValue(Buffer.from("") as never);

    const kc = new MacKeychain();
    kc.setSecret("janus-svc", "biz:acme", "s3cr3t!");

    expect(mockExecFileSync).toHaveBeenCalledOnce();
    const [cmd, args] = mockExecFileSync.mock.calls[0] as [string, string[], unknown];

    expect(cmd).toBe("security");
    expect(args[0]).toBe("add-generic-password");

    // Service and account must be present via their flags.
    const sIdx = args.indexOf("-s");
    expect(sIdx).toBeGreaterThan(-1);
    expect(args[sIdx + 1]).toBe("janus-svc");

    const aIdx = args.indexOf("-a");
    expect(aIdx).toBeGreaterThan(-1);
    expect(args[aIdx + 1]).toBe("biz:acme");

    // The secret is passed as the value after -w (execFileSync argv element —
    // safe, not shell-interpolated). The -w flag must be present.
    const wIdx = args.indexOf("-w");
    expect(wIdx).toBeGreaterThan(-1);
    expect(args[wIdx + 1]).toBe("s3cr3t!");

    // The secret value must appear exactly once (no accidental duplication).
    const secretOccurrences = args.filter((a: string) => a === "s3cr3t!");
    expect(secretOccurrences).toHaveLength(1);
  });

  it("getSecret: calls security find-generic-password; secret value never in argv", () => {
    mockExecFileSync.mockReturnValue(Buffer.from("retrieved-token\n") as never);

    const kc = new MacKeychain();
    const result = kc.getSecret("janus-svc", "biz:acme");

    expect(result).toBe("retrieved-token");
    expect(mockExecFileSync).toHaveBeenCalledOnce();
    const [cmd, args] = mockExecFileSync.mock.calls[0] as [string, string[], unknown];

    expect(cmd).toBe("security");
    expect(args[0]).toBe("find-generic-password");

    // Service and account flags must be present.
    const sIdx = args.indexOf("-s");
    expect(sIdx).toBeGreaterThan(-1);
    expect(args[sIdx + 1]).toBe("janus-svc");

    const aIdx = args.indexOf("-a");
    expect(aIdx).toBeGreaterThan(-1);
    expect(args[aIdx + 1]).toBe("biz:acme");

    // For getSecret, -w is the print-password flag only — no secret value
    // appears in argv (it hasn't been retrieved yet when the call is built).
    expect(args).toContain("-w");
    expect(args).not.toContain("retrieved-token");
  });

  it("getSecret: returns null when security throws (secret not found)", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("security: SecKeychainSearchCopyNext: The specified item could not be found.");
    });

    const kc = new MacKeychain();
    expect(kc.getSecret("janus-svc", "missing-acct")).toBeNull();
  });

  it("deleteSecret: calls security delete-generic-password; no secret value in argv", () => {
    mockExecFileSync.mockReturnValue(Buffer.from("") as never);

    const kc = new MacKeychain();
    kc.deleteSecret("janus-svc", "biz:acme");

    expect(mockExecFileSync).toHaveBeenCalledOnce();
    const [cmd, args] = mockExecFileSync.mock.calls[0] as [string, string[], unknown];

    expect(cmd).toBe("security");
    expect(args[0]).toBe("delete-generic-password");

    // Service and account flags must be present.
    const sIdx = args.indexOf("-s");
    expect(sIdx).toBeGreaterThan(-1);
    expect(args[sIdx + 1]).toBe("janus-svc");

    const aIdx = args.indexOf("-a");
    expect(aIdx).toBeGreaterThan(-1);
    expect(args[aIdx + 1]).toBe("biz:acme");

    // No secret value and no -w flag in a delete call.
    expect(args).not.toContain("-w");
    // argv: sub-command + -s + service + -a + account = 5 elements.
    expect(args).toHaveLength(5);
  });

  it("deleteSecret: does not throw when security reports item not found", () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error("security: SecKeychainSearchCopyNext: The specified item could not be found.");
    });

    const kc = new MacKeychain();
    // deleteSecret is fail-safe — a missing entry is treated as success.
    expect(() => kc.deleteSecret("janus-svc", "missing-acct")).not.toThrow();
  });
});
