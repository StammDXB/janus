import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { draftToOutbox, listOutbox, readOutboxItem, outboxItemPath } from "../src/kernel/control/outbox.js";

const NOW = "2026-06-23T10:00:00Z";
const FAKE_SECRET = "sk-FAKEKEY0123456789abcd";

describe("BC10 draft-to-outbox", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-outbox-")); initData(dataRoot); });

  it("drafts a realm-scoped item with status draft and is readable/listable", () => {
    const item = draftToOutbox(dataRoot, "business", { kind: "report", title: "Weekly nudge", body: "Acme renews Q3." }, NOW);
    expect(item.status).toBe("draft");
    expect(item.realm).toBe("business");
    expect(outboxItemPath(dataRoot, "business", item.id)).toContain("/outbox/business/");
    expect(listOutbox(dataRoot, "business").length).toBe(1);
    expect(readOutboxItem(dataRoot, "business", item.id).title).toBe("Weekly nudge");
    // realm wall: nothing leaks to personal
    expect(listOutbox(dataRoot, "personal").length).toBe(0);
  });

  it("refuses to draft a body containing a secret", () => {
    expect(() => draftToOutbox(dataRoot, "business", { kind: "report", title: "x", body: `key ${FAKE_SECRET}` }, NOW))
      .toThrow(/secret/);
  });

  it("never writes a secret to disk (floor on title too)", () => {
    expect(() => draftToOutbox(dataRoot, "business", { kind: "report", title: `key ${FAKE_SECRET}`, body: "ok" }, NOW))
      .toThrow(/secret/);
  });
});
