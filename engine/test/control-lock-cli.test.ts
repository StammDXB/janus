import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { isLocked } from "../src/kernel/control/lock.js";
import { engagePause } from "../src/kernel/control/killswitch.js";
import { reindexMemory } from "../src/kernel/memory/index-db.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { retrieveMemory } from "../src/kernel/memory/retrieve.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import { withLock } from "../src/kernel/control/lock.js";

const NOW = "2026-06-23T10:00:00Z";

describe("BC11 lock wiring + read-only-in-degraded", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-lockcli-")); initData(dir); });

  it("a reindex under withLock releases the lock afterwards", async () => {
    await withLock(dir, "cli:reindex", NOW, async () => reindexMemory(dir));
    expect(isLocked(dir)).toBe(false);
  });

  it("read-only recall stays available while paused (degraded mode)", async () => {
    await rememberMemory({
      dataRoot: dir, realm: "business", body: "Acme renews the contract in Q3 2026",
      mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(9),
    });
    engagePause(dir, "manual stop", NOW); // degraded: model calls would hard-abort
    const r = retrieveMemory(dir, "business", "when does Acme renew", NOW); // no model call
    const bodies = [...r.core, ...r.relevant].map((x) => x.body);
    expect(bodies.some((b) => b.includes("Acme"))).toBe(true);
  });
});
