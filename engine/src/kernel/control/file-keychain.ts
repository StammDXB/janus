// engine/src/kernel/control/file-keychain.ts
//
// TEST-ONLY KeychainPort backed by a plain JSON file (T5, ~20 lines per
// plan). The session-runner subprocess cannot share the parent test
// process's InMemoryKeychain, so it needs a keychain that persists to disk
// without ever touching the real macOS Keychain. runner.ts refuses to
// construct this unless JANUS_CONTROL_HOME is set (fail closed), so a stray
// spec asking for it can never run against a real ~/.janus.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { KeychainPort } from "./keychain.js";

export class FileKeychain implements KeychainPort {
  constructor(private readonly path: string) {}

  private load(): Record<string, string> {
    if (!existsSync(this.path)) return {};
    return JSON.parse(readFileSync(this.path, "utf8")) as Record<string, string>;
  }

  private save(store: Record<string, string>): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(store));
  }

  private key(service: string, account: string): string {
    return `${service} ${account}`;
  }

  setSecret(service: string, account: string, secret: string): void {
    const store = this.load();
    store[this.key(service, account)] = secret;
    this.save(store);
  }

  getSecret(service: string, account: string): string | null {
    return this.load()[this.key(service, account)] ?? null;
  }

  deleteSecret(service: string, account: string): void {
    const store = this.load();
    delete store[this.key(service, account)];
    this.save(store);
  }
}
