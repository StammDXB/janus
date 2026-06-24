import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { draftToOutbox, approveOutboxItem, readOutboxItem } from "../src/kernel/control/outbox.js";

const NOW = "2026-06-23T10:00:00Z";

describe("BC10 approve outbox item", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-outapp-")); initData(dataRoot); });

  it("flips a draft to approved without changing its content", () => {
    const item = draftToOutbox(dataRoot, "business", { kind: "report", title: "t", body: "b" }, NOW);
    expect(item.status).toBe("draft");
    const approved = approveOutboxItem(dataRoot, "business", item.id);
    expect(approved.status).toBe("approved");
    expect(approved.body).toBe("b");
    expect(readOutboxItem(dataRoot, "business", item.id).status).toBe("approved");
  });
});
