import { describe, it, expect } from "vitest";
import { PANEL_CATALOG, COMMON_PROPS, isCatalogComponent } from "../src/kernel/panel/catalog.js";

describe("panel catalog", () => {
  // T7: ported the two client-only cards (autonomy dial, flight-deck) into the
  // server catalog so the single layout-driven renderer covers everything the
  // old duplicated client builder used to show.
  it("whitelists exactly the seven cockpit components", () => {
    expect(Object.keys(PANEL_CATALOG).sort()).toEqual([
      "anticipation-flight-deck",
      "autonomy-dial",
      "budget-burn",
      "eval-coverage",
      "killswitch-state",
      "ledger-tail",
      "proposal-inbox",
    ]);
  });
  it("allows `title` on every component via COMMON_PROPS", () => {
    expect(COMMON_PROPS.title.type).toBe("string");
  });
  it("ledger-tail declares a numeric `limit` prop", () => {
    expect(PANEL_CATALOG["ledger-tail"].props.limit.type).toBe("number");
  });
  it("isCatalogComponent gates membership", () => {
    expect(isCatalogComponent("ledger-tail")).toBe(true);
    expect(isCatalogComponent("arbitrary-iframe")).toBe(false);
  });
});
