// The FIXED, whitelisted component catalog. This file lives in engine/ — it is
// infra Janus CANNOT rewrite through the gate (isSafeClass rejects any `engine`
// path segment). Janus may only rearrange/retitle these components via the
// data/control/panel.layout.json file. Adding a component = an engine edit = gated.

export interface PropSpec {
  type: "string" | "number";
  required?: boolean;
}

export interface ComponentSpec {
  props: Record<string, PropSpec>;
}

// Allowed on every component.
export const COMMON_PROPS: Record<string, PropSpec> = {
  title: { type: "string" },
};

export const PANEL_CATALOG: Record<string, ComponentSpec> = {
  "killswitch-state": { props: {} },
  "budget-burn": { props: {} },
  "eval-coverage": { props: {} },
  "proposal-inbox": { props: {} },
  "ledger-tail": { props: { limit: { type: "number" } } },
  "autonomy-dial": { props: {} },
  "anticipation-flight-deck": { props: {} },
};

export function isCatalogComponent(type: string): boolean {
  return Object.prototype.hasOwnProperty.call(PANEL_CATALOG, type);
}
