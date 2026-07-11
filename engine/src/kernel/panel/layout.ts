import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PANEL_CATALOG, COMMON_PROPS, isCatalogComponent, type PropSpec } from "./catalog.js";

export const LAYOUT_VERSION = 1;

export interface PanelNode {
  type: string;
  title?: string;
  limit?: number;
}

export interface PanelLayout {
  version: number;
  title: string;
  panels: PanelNode[];
}

export const DEFAULT_LAYOUT: PanelLayout = {
  version: LAYOUT_VERSION,
  title: "Janus Control Panel",
  panels: [
    { type: "killswitch-state", title: "Killswitch" },
    { type: "budget-burn", title: "Budget (today)" },
    { type: "eval-coverage", title: "Never-downgrade coverage" },
    { type: "proposal-inbox", title: "Proposal inbox" },
    { type: "ledger-tail", title: "Autonomy ledger", limit: 15 },
    { type: "autonomy-dial", title: "Autonomy dial" },
    { type: "anticipation-flight-deck", title: "Flight Deck — what I'm anticipating" },
  ],
};

export function layoutPath(dataRoot: string): string {
  return join(dataRoot, "control", "panel.layout.json");
}

export function parseLayout(json: string): PanelLayout {
  const o = JSON.parse(json) as unknown;
  if (typeof o !== "object" || o === null || Array.isArray(o)) {
    throw new Error("panel layout must be a JSON object");
  }
  const l = o as Partial<PanelLayout>;
  if (typeof l.version !== "number" || typeof l.title !== "string" || !Array.isArray(l.panels)) {
    throw new Error("panel layout requires numeric `version`, string `title`, and array `panels`");
  }
  for (const panel of l.panels as unknown[]) {
    if (typeof panel !== "object" || panel === null || typeof (panel as Record<string, unknown>).type !== "string") {
      throw new Error("each panel in `panels` must be an object with a string `type` field");
    }
  }
  return l as PanelLayout;
}

function checkProp(errors: string[], type: string, key: string, value: unknown): void {
  const spec: PropSpec | undefined = COMMON_PROPS[key] ?? PANEL_CATALOG[type].props[key];
  if (!spec) {
    errors.push(`unknown prop "${key}" on "${type}"`);
    return;
  }
  if (typeof value !== spec.type) {
    errors.push(`prop "${key}" on "${type}" must be ${spec.type}, got ${typeof value}`);
  }
}

export function validateLayout(layout: PanelLayout): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (layout.version !== LAYOUT_VERSION) {
    errors.push(`unknown layout version ${layout.version} (expected ${LAYOUT_VERSION})`);
  }
  if (typeof layout.title !== "string") errors.push("title must be a string");
  if (!Array.isArray(layout.panels)) {
    errors.push("panels must be an array");
    return { ok: false, errors };
  }
  for (const node of layout.panels) {
    if (typeof node?.type !== "string" || !isCatalogComponent(node.type)) {
      errors.push(`unknown component "${node?.type}"`);
      continue;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "type") continue;
      checkProp(errors, node.type, key, value);
    }
    for (const [key, spec] of Object.entries(PANEL_CATALOG[node.type].props)) {
      if (spec.required && !(key in node)) errors.push(`missing required prop "${key}" on "${node.type}"`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function seedPanelLayout(dataRoot: string): boolean {
  const p = layoutPath(dataRoot);
  if (existsSync(p)) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(DEFAULT_LAYOUT, null, 2) + "\n");
  return true;
}
