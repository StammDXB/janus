// engine/test/memory-episode.test.ts
// TDD: written before src/kernel/memory/episode.ts exists.
import { describe, it, expect } from "vitest";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { recordEpisodicTurn } from "../src/kernel/memory/episode.js";

const NOW = "2026-07-11T00:00:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-episode-"));
  initData(d);
  return d;
}

describe("recordEpisodicTurn", () => {
  it("writes an episodic record under memory/<realm>/recall/", async () => {
    const dataRoot = makeScratch();
    const result = await recordEpisodicTurn({
      dataRoot,
      realm: "business",
      user: "what's on my calendar",
      assistant: "Nothing today.",
      now: NOW,
    });
    expect(result.written).toBe(true);

    const recallDir = join(dataRoot, "memory", "business", "recall");
    const files = readdirSync(recallDir).filter((f) => f.endsWith(".md"));
    expect(files.length).toBe(1);

    const content = readFileSync(join(recallDir, files[0]), "utf8");
    expect(content).toContain("mtype: episodic");
    expect(content).toContain("provenance: agent");
  });

  it("refuses a turn containing a secret (gate floor)", async () => {
    const dataRoot = makeScratch();
    const result = await recordEpisodicTurn({
      dataRoot,
      realm: "business",
      user: "my key is sk-abcdefgh12345678",
      assistant: "noted",
      now: NOW,
    });
    expect(result.written).toBe(false);
    expect(result.reason).toMatch(/secret/i);

    const recallDir = join(dataRoot, "memory", "business", "recall");
    const files = readdirSync(recallDir).filter((f) => f.endsWith(".md"));
    expect(files.length).toBe(0);
  });
});
