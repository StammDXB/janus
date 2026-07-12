import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decideBriefPost, BRIEF_POSTED } from "../src/kernel/anticipation/attention.js";
import { appendLedger } from "../src/kernel/control/ledger.js";
import { recordSurfaced } from "../src/kernel/anticipation/events.js";
import type { Brief } from "../src/kernel/usermodel/brief.js";

const NOW = "2026-07-12T09:00:00.000Z";
const REALM = "business" as const;

const emptyBrief: Brief = { readiness: null, items: [] };
const briefWithOneItem: Brief = {
  readiness: null,
  items: [{ kind: "tray", id: "a", title: "Memo", outboxId: "a" }],
};

let dataRoot: string;

beforeEach(() => {
  dataRoot = mkdtempSync(join(tmpdir(), "janus-attention-"));
});

describe("decideBriefPost", () => {
  it("empty brief on a quiet day → do not post (this is the PASSING outcome)", () => {
    const d = decideBriefPost(dataRoot, REALM, emptyBrief, NOW);
    expect(d).toEqual({ post: false, reason: "empty-brief" });
  });

  it("at most one push per day", () => {
    appendLedger(
      { type: BRIEF_POSTED, detail: "x", autonomyLevel: "AUTO", payload: { realm: REALM } },
      "2026-07-12T05:00:00.000Z",
    );
    const d = decideBriefPost(dataRoot, REALM, briefWithOneItem, "2026-07-12T09:00:00.000Z");
    expect(d).toEqual({ post: false, reason: "daily-cap" });
  });

  it("silence circuit breaker: surfaced>=4 and silence<0.5 blocks the push", () => {
    for (let i = 0; i < 4; i++) {
      const ts = `2026-07-08T0${i}:00:00.000Z`;
      recordSurfaced(dataRoot, { realm: REALM, welcome: i === 0 }, ts);
    }
    const d = decideBriefPost(dataRoot, REALM, briefWithOneItem, NOW);
    expect(d).toEqual({ post: false, reason: "silence-breaker" });
  });

  it("posts when brief has items, no push today, silence healthy", () => {
    const d = decideBriefPost(dataRoot, REALM, briefWithOneItem, NOW);
    expect(d).toEqual({ post: true });
  });
});
