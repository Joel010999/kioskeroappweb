import { beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/server/db/client";
import { escapeLikePattern } from "@/server/validation/request";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

import { getStock, getTopProducts } from "./dashboard";
import { getSuggestions } from "./demand";
import { getWeeklyReplenishment } from "./weekly-replenishment";
import { listBranchBaseStock } from "@/server/base-stock/repository";
import { listSupplyRules } from "@/server/supply/rules-repository";

const scope = { organizationId: 1, sourceId: "pv1", branchId: 2 };
const TRICKY_SEARCH = "50%_!";

type CapturedCall = { sql: string; values: readonly unknown[] };
const calls: CapturedCall[] = [];

async function capture(run: () => Promise<unknown>) {
  calls.length = 0;
  vi.mocked(query).mockImplementation(async (sql: string, values: readonly unknown[] = []) => {
    calls.push({ sql, values });
    return { rows: [] } as never;
  });
  await run();
  const likeCalls = calls.filter((call) => call.sql.includes("ILIKE"));
  expect(likeCalls.length).toBeGreaterThan(0);
  return likeCalls;
}

describe("QA-035: comodines literales en búsquedas ILIKE", () => {
  beforeEach(() => {
    vi.mocked(query).mockReset();
    calls.length = 0;
  });

  it("escapeLikePattern escapa %, _ y ! con el carácter ESCAPE '!'", () => {
    expect(escapeLikePattern("50%")).toBe("50!%");
    expect(escapeLikePattern("SKU_1")).toBe("SKU!_1");
    expect(escapeLikePattern("a!b")).toBe("a!!b");
    expect(escapeLikePattern("50%_!")).toBe("50!%!_!!");
    expect(escapeLikePattern("alfajor")).toBe("alfajor");
  });

  it("dashboard.getTopProducts escapa el patrón y usa ESCAPE '!'", async () => {
    const likeCalls = await capture(() =>
      getTopProducts(scope, { from: "2026-01-01", to: "2026-01-31", toExclusive: "2026-02-01", previousFrom: "2025-12-02", previousToExclusive: "2026-01-01" }, 10, TRICKY_SEARCH));
    for (const call of likeCalls) {
      expect(call.sql).toContain("ILIKE $6 ESCAPE '!'");
      expect(call.values).toContain(`%${escapeLikePattern(TRICKY_SEARCH)}%`);
      expect(call.values).not.toContain(`%${TRICKY_SEARCH}%`);
    }
  });

  it("dashboard.getStock escapa el patrón y usa ESCAPE '!'", async () => {
    const likeCalls = await capture(() => getStock(scope, { search: TRICKY_SEARCH, limit: 10, offset: 0 }));
    for (const call of likeCalls) {
      expect(call.sql).toContain("ESCAPE '!'");
      expect(call.values).toContain(`%${escapeLikePattern(TRICKY_SEARCH)}%`);
    }
  });

  it("demand.getSuggestions escapa el patrón y usa ESCAPE '!'", async () => {
    const likeCalls = await capture(() => getSuggestions(scope, { search: TRICKY_SEARCH, limit: 10, offset: 0 }));
    for (const call of likeCalls) {
      expect(call.sql).toContain("ESCAPE '!'");
      expect(call.values).toContain(`%${escapeLikePattern(TRICKY_SEARCH)}%`);
    }
  });

  it("weekly-replenishment escapa el patrón en todos los ILIKE del bloque de búsqueda", async () => {
    const likeCalls = await capture(() =>
      getWeeklyReplenishment({ scope, depotSourceId: "depot1", planningDate: "2026-12-21", search: TRICKY_SEARCH, limit: 10, offset: 0 }));
    for (const call of likeCalls) {
      const ilikeCount = (call.sql.match(/ILIKE \$6 ESCAPE '!'/g) ?? []).length;
      expect(ilikeCount).toBe(5);
      expect(call.values).toContain(`%${escapeLikePattern(TRICKY_SEARCH)}%`);
    }
  });

  it("base-stock escapa el patrón en todos los ILIKE del bloque de búsqueda", async () => {
    const likeCalls = await capture(() =>
      listBranchBaseStock(scope, "depot1", { search: TRICKY_SEARCH, limit: 10, offset: 0 }));
    for (const call of likeCalls) {
      expect(call.sql).toContain("ESCAPE '!'");
      expect(call.values).toContain(`%${escapeLikePattern(TRICKY_SEARCH)}%`);
    }
  });

  it("supply rules escapa el patrón en todos los ILIKE del bloque de búsqueda", async () => {
    const likeCalls = await capture(() =>
      listSupplyRules(scope, { search: TRICKY_SEARCH, limit: 10, offset: 0 }, "depot1"));
    for (const call of likeCalls) {
      expect(call.sql).toContain("ESCAPE '!'");
      expect(call.values).toContain(`%${escapeLikePattern(TRICKY_SEARCH)}%`);
    }
  });
});
