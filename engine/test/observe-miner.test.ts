import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  mineTranscriptDir,
  summarizeByProject,
  renderDigestBody,
} from "../src/kernel/observe/miner.js";

let src: string;

beforeEach(() => {
  src = mkdtempSync(join(tmpdir(), "janus-observe-miner-"));

  const projA = join(src, "proj-a");
  mkdirSync(projA, { recursive: true });

  const s1Lines = [
    JSON.stringify({ type: "ai-title", aiTitle: "Fix Nara booking pipeline", sessionId: "s1" }),
    JSON.stringify({
      type: "user",
      cwd: "/Users/lucasstamm/nara",
      gitBranch: "main",
      timestamp: "2026-07-11T09:00:00.000Z",
      sessionId: "s1",
      message: { role: "user", content: "..." },
    }),
    JSON.stringify({
      type: "assistant",
      cwd: "/Users/lucasstamm/nara",
      gitBranch: "main",
      timestamp: "2026-07-11T10:30:00.000Z",
      sessionId: "s1",
      message: { role: "assistant", content: [] },
    }),
    JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: "2026-07-11T09:00:00.000Z", sessionId: "s1" }),
    "{this is not json",
  ];
  writeFileSync(join(projA, "s1.jsonl"), s1Lines.join("\n") + "\n", "utf8");

  const s2Lines = [
    JSON.stringify({ type: "ai-title", aiTitle: "Rotate key sk-FAKEKEY0123456789abcd", sessionId: "s2" }),
    JSON.stringify({
      type: "user",
      cwd: "/Users/lucasstamm/nara",
      gitBranch: "main",
      timestamp: "2026-07-11T11:00:00.000Z",
      sessionId: "s2",
      message: { role: "user", content: "..." },
    }),
  ];
  writeFileSync(join(projA, "s2.jsonl"), s2Lines.join("\n") + "\n", "utf8");

  const projB = join(src, "proj-b");
  mkdirSync(projB, { recursive: true });
  const s3Lines = [
    JSON.stringify({ type: "ai-title", aiTitle: "Old work outside window", sessionId: "s3" }),
    JSON.stringify({
      type: "user",
      cwd: "/Users/lucasstamm/other",
      gitBranch: "main",
      timestamp: "2026-07-05T09:00:00.000Z",
      sessionId: "s3",
      message: { role: "user", content: "..." },
    }),
  ];
  writeFileSync(join(projB, "s3.jsonl"), s3Lines.join("\n") + "\n", "utf8");
});

describe("mineTranscriptDir", () => {
  it("extracts in-window sessions, skips malformed lines, excludes out-of-window sessions", () => {
    const sessions = mineTranscriptDir(src, "2026-07-11T05:00:00.000Z", "2026-07-12T05:00:00.000Z");
    expect(sessions).toHaveLength(2);

    const s1 = sessions.find((s) => s.sessionId === "s1")!;
    expect(s1.title).toBe("Fix Nara booking pipeline");
    expect(s1.cwd).toBe("/Users/lucasstamm/nara");
    expect(s1.gitBranch).toBe("main");
    expect(s1.start).toBe("2026-07-11T09:00:00.000Z");
    expect(s1.end).toBe("2026-07-11T10:30:00.000Z");
    expect(s1.userPrompts).toBe(1);
  });

  it("floors a secret-bearing title at extraction (title becomes null, never leaks)", () => {
    const sessions = mineTranscriptDir(src, "2026-07-11T05:00:00.000Z", "2026-07-12T05:00:00.000Z");
    const s2 = sessions.find((s) => s.sessionId === "s2")!;
    expect(s2.title).toBeNull();
  });
});

describe("summarizeByProject + renderDigestBody", () => {
  it("groups sessions by cwd, attaches commits, renders a secret-free body", () => {
    const sessions = mineTranscriptDir(src, "2026-07-11T05:00:00.000Z", "2026-07-12T05:00:00.000Z");
    const digests = summarizeByProject(sessions, [{ cwd: "/Users/lucasstamm/nara", subjects: ["fix(nara): rates"] }]);

    expect(digests).toHaveLength(1);
    expect(digests[0].titles).toEqual(["Fix Nara booking pipeline"]);
    expect(digests[0].commits).toEqual(["fix(nara): rates"]);

    const body = renderDigestBody(digests[0]);
    expect(body).toContain("Fix Nara booking pipeline");
    expect(body).not.toContain("sk-");
  });
});
