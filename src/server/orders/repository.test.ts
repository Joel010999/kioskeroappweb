import { beforeEach, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock("@/server/db/client", () => ({ query }));

import { listBranchReplenishmentOrders } from "./repository";

const options = {
  planningDate: "2026-09-12",
  activeOnly: true,
  limit: 25,
  offset: 0,
};

describe("branch replenishment orders", () => {
  beforeEach(() => {
    query.mockReset();
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ count: "0" }] });
  });

  it.each([
    ["PV1", 2],
    ["PV2", 3],
  ])("uses the authorized %s origin branch", async (_label, originBranchId) => {
    await listBranchReplenishmentOrders(
      { organizationId: 1, originBranchId, destinationBranchId: 1 },
      options,
    );

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("o.organization_id=$1"),
      [1, originBranchId, 1, null, "2026-09-12", true, null, 25, 0],
    );
    expect(String(query.mock.calls[0][0])).toContain("o.origin_branch_id=$2");
    expect(String(query.mock.calls[0][0])).toContain(
      "o.destination_branch_id=$3",
    );
  });

  it("excludes cancelled and completed orders when checking for an active request", async () => {
    await listBranchReplenishmentOrders(
      { organizationId: 1, originBranchId: 2, destinationBranchId: 1 },
      options,
    );

    expect(String(query.mock.calls[0][0])).toContain(
      "o.status <> 'CANCELLED' AND o.status <> 'COMPLETED'",
    );
  });

  it.each([
    ["100%", "%100!%%"],
    ["_", "%!_%"],
    ["misky", "%misky%"],
  ])("escapes wildcards in the %s search term", async (search, expected) => {
    await listBranchReplenishmentOrders(
      { organizationId: 1, originBranchId: 2, destinationBranchId: 1 },
      { ...options, search },
    );

    expect(String(query.mock.calls[0][0])).toContain("ESCAPE '!'");
    expect(query.mock.calls[0][1]).toContain(expected);
  });

  it.each(["5", "#5"])("keeps the %s search on the exact numeric branch", async (search) => {
    await listBranchReplenishmentOrders(
      { organizationId: 1, originBranchId: 2, destinationBranchId: 1 },
      { ...options, search },
    );

    const sql = String(query.mock.calls[0][0]);
    expect(sql).toContain("o.id::text = $8");
    expect(sql).not.toContain("ILIKE");
    expect(query.mock.calls[0][1]).toContain("5");
  });

  it("keeps the organization in the lookup scope", async () => {
    await listBranchReplenishmentOrders(
      { organizationId: 9, originBranchId: 2, destinationBranchId: 1 },
      options,
    );

    expect(query.mock.calls[0][1]).toEqual([
      9,
      2,
      1,
      null,
      "2026-09-12",
      true,
      null,
      25,
      0,
    ]);
  });

  it("matches a GENERAL order or the same supplier when targetSupplier is given", async () => {
    await listBranchReplenishmentOrders(
      { organizationId: 1, originBranchId: 2, destinationBranchId: 1 },
      { ...options, targetSupplier: "50350" },
    );

    const sql = String(query.mock.calls[0][0]);
    expect(sql).toContain(
      "o.target_supplier IS NULL OR o.target_supplier = $7",
    );
    expect(query.mock.calls[0][1]).toEqual([
      1,
      2,
      1,
      null,
      "2026-09-12",
      true,
      "50350",
      25,
      0,
    ]);
  });
});
