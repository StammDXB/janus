// engine/src/cli/web-command.ts
// S7 T5 — `janus web enable|disable|allow|list`: operator-only plumbing for
// the governed web-fetch path (kernel/web/fetch.ts, kernel/tools/web-tools.ts).
// Every action here is a plain read-modify-write of control-plane JSON files
// (web-allowlist.json, config.json) plus a ledger entry — no network call, no
// model call. Business realm only in practice: the personal-realm cloud wall
// already refuses agent sessions in that realm (governed-agent-port.ts), so
// there is nothing web-specific to gate here beyond what the chokepoint
// (agent-guard.ts) and the tool handler already enforce.
import type { Command } from "commander";
import { appendLedger } from "../kernel/control/ledger.js";
import { loadControlConfig, saveControlConfig } from "../kernel/control/config.js";
import { loadWebAllowlist, saveWebAllowlist } from "../kernel/web/allowlist.js";

function fail(err: unknown): void {
  console.log(`error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}

export function registerWebCommands(program: Command): void {
  const web = program.command("web").description("govern the web.fetch tool — deny-by-default allowlist + enable flag");

  web.command("allow")
    .description("add a host (or *.suffix wildcard) to the web-fetch allowlist")
    .argument("<domain>", "exact host or *.suffix wildcard, e.g. docs.example.com or *.docs.example.com")
    .option("--data <path>", "data root")
    .action((domain: string) => {
      const now = new Date().toISOString();
      try {
        const current = loadWebAllowlist();
        const allow = current.allow.includes(domain) ? current.allow : [...current.allow, domain];
        saveWebAllowlist({ allow });
        appendLedger({ type: "web-allowlist-updated", detail: `allow ${domain}`, autonomyLevel: "OPERATOR" }, now);
        console.log(`web: allowlisted "${domain}" (${allow.length} host(s) total)`);
      } catch (err) {
        fail(err);
      }
    });

  web.command("enable")
    .description("enable the governed web-fetch tool (still requires an allowlisted host)")
    .option("--data <path>", "data root")
    .action(() => {
      const now = new Date().toISOString();
      try {
        const cfg = loadControlConfig();
        saveControlConfig({ ...cfg, webEnabled: true });
        appendLedger({ type: "web-enabled", detail: "webEnabled -> true", autonomyLevel: "OPERATOR" }, now);
        console.log("web: enabled (allowlist a host with: janus web allow <domain>)");
      } catch (err) {
        fail(err);
      }
    });

  web.command("disable")
    .description("disable the governed web-fetch tool")
    .option("--data <path>", "data root")
    .action(() => {
      const now = new Date().toISOString();
      try {
        const cfg = loadControlConfig();
        saveControlConfig({ ...cfg, webEnabled: false });
        appendLedger({ type: "web-disabled", detail: "webEnabled -> false", autonomyLevel: "OPERATOR" }, now);
        console.log("web: disabled");
      } catch (err) {
        fail(err);
      }
    });

  web.command("list")
    .description("show the web-fetch enabled state and allowlisted domains")
    .option("--data <path>", "data root")
    .action(() => {
      const cfg = loadControlConfig();
      const { allow } = loadWebAllowlist();
      console.log(`web: ${cfg.webEnabled ? "enabled" : "disabled"}`);
      if (allow.length === 0) {
        console.log("no domains allowlisted — add one with: janus web allow <domain>");
        return;
      }
      for (const d of allow) console.log(`  ${d}`);
    });
}
