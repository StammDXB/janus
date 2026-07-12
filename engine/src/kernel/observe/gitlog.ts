// engine/src/kernel/observe/gitlog.ts
// Injectable seam for reading commit subjects within an observe window.
// RealGitLog is the only place that shells out to git; any error (non-repo,
// missing binary, bad path) fails closed to an empty list — never throws.
import { execFileSync } from "node:child_process";

export interface GitLogPort {
  subjects(cwd: string, sinceIso: string, untilIso: string): string[];
}

export class RealGitLog implements GitLogPort {
  subjects(cwd: string, sinceIso: string, untilIso: string): string[] {
    try {
      const out = execFileSync(
        "git",
        ["-C", cwd, "log", `--since=${sinceIso}`, `--until=${untilIso}`, "--pretty=%s"],
        { encoding: "utf8" },
      );
      return out.split("\n").filter((line) => line.trim().length > 0);
    } catch {
      return [];
    }
  }
}
