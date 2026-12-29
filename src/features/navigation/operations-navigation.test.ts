import { describe, expect, it } from "vitest";
import {
  branchDisplayName,
  isNavigationActive,
  navigationForRole,
} from "./operations-navigation";

describe("operational navigation", () => {
  it("shows PV screens without warehouse-only navigation", () => {
    const links = navigationForRole("PV").map((item) => item.href);
    expect(links).toContain("/orders");
    expect(links).toContain("/supply-rules");
    expect(links).toContain("/replenishment");
    expect(links).toContain("/base-stock");
    expect(links).not.toContain("/orders/warehouse");
    expect(links.every((href) => !href.startsWith("/api/"))).toBe(true);
    expect(links.every((href) => !href.includes("branch_id"))).toBe(true);
  });

  it("shows the warehouse inbox without PV-only navigation", () => {
    const links = navigationForRole("WAREHOUSE").map((item) => item.href);
    expect(links).toEqual(["/dashboard", "/orders/warehouse"]);
    expect(links).not.toContain("/replenishment");
    expect(links).not.toContain("/base-stock");
    expect(links).not.toContain("/supply-rules");
  });

  it("keeps orders active for a PV detail and identifies each location", () => {
    expect(isNavigationActive("/orders/42", "/orders")).toBe(true);
    expect(isNavigationActive("/orders/warehouse/42", "/orders")).toBe(false);
    expect(
      isNavigationActive("/orders/warehouse/42", "/orders/warehouse"),
    ).toBe(true);
    expect(branchDisplayName(2, "PV")).toBe("Centro");
    expect(branchDisplayName(3, "PV")).toBe("Jardín");
    expect(branchDisplayName(1, "WAREHOUSE")).toBe("Depósito");
  });
});
