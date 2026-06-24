import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildProgram } from "../src/cli/janus.js";

function withData<T>(fn: (d: string) => Promise<T>): Promise<T> {
  const d = mkdtempSync(join(tmpdir(), "janus-cli-wall-"));
  initData(d);
  return fn(d).finally(() => rmSync(d, { recursive: true, force: true }));
}

describe("personal realm cloud-wall (CLI)", () => {
  it("refuses `run` in the personal realm with the cloud-wall message (no model call)", async () => {
    await withData(async (d) => {
      const logs: string[] = [];
      const spy = (m?: unknown) => { logs.push(String(m)); };
      const orig = console.log; console.log = spy as typeof console.log;
      try {
        await buildProgram().parseAsync(
          ["node", "janus", "run", "say hi", "--realm", "personal", "--data", d],
        );
      } catch (err) {
        logs.push((err as Error).name);
      } finally {
        console.log = orig;
      }
      expect(logs.join("\n")).toMatch(/cloud-walled|PersonalRealmCloudWallError/);
    });
  });

  it("stores a personal memory deterministically (no model) under the wall", async () => {
    await withData(async (d) => {
      const orig = console.log; const logs: string[] = [];
      console.log = ((m?: unknown) => { logs.push(String(m)); }) as typeof console.log;
      try {
        await buildProgram().parseAsync(
          ["node", "janus", "remember", "Personal note: dentist Tuesday", "--realm", "personal", "--data", d],
        );
      } finally { console.log = orig; }
      expect(logs.join("\n")).toMatch(/remembered:/);
    });
  });
});
