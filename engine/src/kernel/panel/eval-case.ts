import { readFileSync } from "node:fs";
import type { EvalCase } from "../eval/types.js";
import { parseLayout, validateLayout, layoutPath } from "./layout.js";

export const PANEL_EVAL_CASE_ID = "panel:layout:valid";
export const PANEL_CAPABILITY = "panel:layout";

// Deterministic: validates <dataRoot>/control/panel.layout.json against the fixed
// catalog. No model call. Used against the worktree root (propose) and the live
// root (apply) — mirrors loadSkillEvalCases.
export function loadPanelEvalCase(dataRoot: string): EvalCase {
  return {
    id: PANEL_EVAL_CASE_ID,
    dimension: "capability",
    tier: "deterministic",
    capability: PANEL_CAPABILITY,
    description: "The control-panel layout parses and validates against the fixed component catalog.",
    run: async () => {
      let layout;
      try {
        layout = parseLayout(readFileSync(layoutPath(dataRoot), "utf8"));
      } catch (e) {
        return { score: 0, pass: false, detail: `layout did not parse: ${(e as Error).message}` };
      }
      const v = validateLayout(layout);
      return v.ok
        ? { score: 1, pass: true, detail: "layout valid against catalog" }
        : { score: 0, pass: false, detail: v.errors.join("; ") };
    },
  };
}
