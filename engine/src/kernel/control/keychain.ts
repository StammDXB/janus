import { execFileSync } from "node:child_process";

// The Keychain is a quarantined platform seam (mirrors the LLM adapter pattern):
// kernel code depends only on KeychainPort, never on the `security` binary directly.
export interface KeychainPort {
  setSecret(service: string, account: string, secret: string): void;
  getSecret(service: string, account: string): string | null;
  deleteSecret(service: string, account: string): void;
}

// macOS Keychain via the `security` CLI. All inputs are passed as argv elements
// (never interpolated into a shell string) so they cannot be injection vectors.
export class MacKeychain implements KeychainPort {
  setSecret(service: string, account: string, secret: string): void {
    // -U updates if it already exists; -w sets the password value.
    execFileSync("security", ["add-generic-password", "-U", "-s", service, "-a", account, "-w", secret], { stdio: "pipe" });
  }

  getSecret(service: string, account: string): string | null {
    try {
      return execFileSync("security", ["find-generic-password", "-s", service, "-a", account, "-w"], { stdio: "pipe" })
        .toString()
        .replace(/\n$/, "");
    } catch {
      return null; // not found
    }
  }

  deleteSecret(service: string, account: string): void {
    try {
      execFileSync("security", ["delete-generic-password", "-s", service, "-a", account], { stdio: "pipe" });
    } catch {
      // already absent — revoke is fail-safe, so a missing entry is success.
    }
  }
}

export class InMemoryKeychain implements KeychainPort {
  private store = new Map<string, string>();
  private key(service: string, account: string): string { return `${service} ${account}`; }
  setSecret(service: string, account: string, secret: string): void { this.store.set(this.key(service, account), secret); }
  getSecret(service: string, account: string): string | null { return this.store.get(this.key(service, account)) ?? null; }
  deleteSecret(service: string, account: string): void { this.store.delete(this.key(service, account)); }
}
