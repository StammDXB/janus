import { describe, it, expect } from "vitest";
import { PANEL_CATALOG, COMMON_PROPS, isCatalogComponent } from "../src/kernel/panel/catalog.js";

describe("panel catalog", () => {
  it("whitelists exactly the five cockpit components", () => {
    expect(Object.keys(PANEL_CATALOG).sort()).toEqual(
      ["budget-burn", "eval-coverage", "killswitch-state", "ledger-tail", "proposal-inbox"],
    );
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
