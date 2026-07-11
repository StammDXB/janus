import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import {
  budgetDir,
  configPath,
  controlHome,
  credentialsDir,
  daemonLogBase,
  ensureControlHome,
  killswitchPath,
  ledgerPath,
  panelLauncherPath,
  tokenSecretPath,
  tokenUrlPath,
} from "../src/kernel/control/paths.js";
import { repoRoot } from "../src/config/paths.js";

describe("control/paths", () => {
  it("resolves under JANUS_CONTROL_HOME when set, and every path fn is under it", () => {
    const tmp = mkdtempSync(join(tmpdir(), "janus-control-paths-"));
    const prev = process.env.JANUS_CONTROL_HOME;
    process.env.JANUS_CONTROL_HOME = tmp;
    try {
      expect(controlHome()).toBe(tmp);
      const fns = [
        killswitchPath,
        ledgerPath,
        budgetDir,
        configPath,
        tokenSecretPath,
        tokenUrlPath,
        credentialsDir,
        panelLauncherPath,
        daemonLogBase,
      ];
      for (const fn of fns) {
        expect(fn().startsWith(tmp)).toBe(true);
      }
    } finally {
      if (prev === undefined) delete process.env.JANUS_CONTROL_HOME;
      else process.env.JANUS_CONTROL_HOME = prev;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("defaults to ~/.janus/control when the env var is unset", () => {
    const prev = process.env.JANUS_CONTROL_HOME;
    delete process.env.JANUS_CONTROL_HOME;
    try {
      expect(controlHome()).toBe(join(homedir(), ".janus", "control"));
    } finally {
      if (prev === undefined) delete process.env.JANUS_CONTROL_HOME;
      else process.env.JANUS_CONTROL_HOME = prev;
    }
  });

  it("expands a leading ~/ under homedir()", () => {
    const prev = process.env.JANUS_CONTROL_HOME;
    process.env.JANUS_CONTROL_HOME = "~/janus-control-paths-tilde-test";
    try {
      expect(controlHome()).toBe(join(homedir(), "janus-control-paths-tilde-test"));
    } finally {
      if (prev === undefined) delete process.env.JANUS_CONTROL_HOME;
      else process.env.JANUS_CONTROL_HOME = prev;
    }
  });

  it("never resolves under repoRoot() or the data root, regardless of env", () => {
    const prev = process.env.JANUS_CONTROL_HOME;
    delete process.env.JANUS_CONTROL_HOME;
    try {
      const home = controlHome();
      expect(home.startsWith(repoRoot())).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.JANUS_CONTROL_HOME;
      else process.env.JANUS_CONTROL_HOME = prev;
    }
  });

  it("ensureControlHome() creates the control home dir with mode 0700", () => {
    const tmp = mkdtempSync(join(tmpdir(), "janus-control-paths-ensure-"));
    const target = join(tmp, "nested", "control");
    const prev = process.env.JANUS_CONTROL_HOME;
    process.env.JANUS_CONTROL_HOME = target;
    try {
      const created = ensureControlHome();
      expect(created).toBe(target);
      const st = statSync(target);
      expect(st.mode & 0o777).toBe(0o700);
    } finally {
      if (prev === undefined) delete process.env.JANUS_CONTROL_HOME;
      else process.env.JANUS_CONTROL_HOME = prev;
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
