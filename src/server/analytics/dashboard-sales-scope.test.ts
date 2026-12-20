import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
}));

import { query } from "@/server/db/client";
import { getAttention, getOverview, getTimeseries, getTopProducts } from "./dashboard";

const scope = { sourceId: "src-1", branchId: 2, organizationId: 1 };
const period = {
  from: "2026-11-01",
  to: "2026-11-30",
  toExclusive: "2026-12-01",
  previousFrom: "2026-10-01",
  previousToExclusive: "2026-11-01",
};

function mockEmptyOverview() {
  vi.mocked(query).mockResolvedValue({
    rows: [{
      net_units: "0", movements: "0", previous_net_units: "0", stock_total: "0",
      products_without_stock: "0", active_products: "0", last_updated_at: null,
    }],
  } as never);
}

describe("dashboard net-sales scope", () => {
  beforeEach(() => {
    vi.mocked(query).mockReset();
  });

  it("getOverview only counts retail sales comprobantes as positive units", async () => {
    mockEmptyOverview();
    await getOverview(scope, period);
    const sql = vi.mocked(query).mock.calls[0][0] as string;
    expect(sql).toContain("'TICK'");
    expect(sql).toContain("'PRES'");
    expect(sql).toContain("'FACV'");
  });

  it("getOverview never subtracts inbound HOJD transfers or counts outbound HOJC transfers", async () => {
    mockEmptyOverview();
    await getOverview(scope, period);
    const sql = vi.mocked(query).mock.calls[0][0] as string;
    expect(sql).not.toContain("'HOJD'");
    expect(sql).not.toContain("'HOJC'");
  });

  it("getOverview subtracts sales credit notes NC_V and NC_F only", async () => {
    mockEmptyOverview();
    await getOverview(scope, period);
    const sql = vi.mocked(query).mock.calls[0][0] as string;
    expect(sql).toContain("'NC_V'");
    expect(sql).toContain("'NC_F'");
  });

  it("getOverview counts movements only for rows that contribute to net sales", async () => {
    mockEmptyOverview();
    await getOverview(scope, period);
    const sql = vi.mocked(query).mock.calls[0][0] as string;
    expect(sql).toMatch(/COUNT\(\*\)\s+FILTER\s*\(WHERE/i);
  });

  it("getTimeseries applies the same net-sales scope", async () => {
    vi.mocked(query).mockResolvedValue({ rows: [] } as never);
    await getTimeseries(scope, period, "day");
    const sql = vi.mocked(query).mock.calls[0][0] as string;
    expect(sql).toContain("'TICK'");
    expect(sql).not.toContain("'HOJD'");
  });

  it("getTopProducts applies the same net-sales scope", async () => {
    vi.mocked(query).mockResolvedValue({ rows: [] } as never);
    await getTopProducts(scope, period, 10);
    const sql = vi.mocked(query).mock.calls[0][0] as string;
    expect(sql).toContain("'TICK'");
    expect(sql).not.toContain("'HOJD'");
  });

  it("getAttention measures activity with the same net-sales scope", async () => {
    vi.mocked(query).mockResolvedValue({
      rows: [{ negative_stock: {}, out_of_stock: {}, no_movement: {} }],
    } as never);
    await getAttention(scope, period);
    const sql = vi.mocked(query).mock.calls[0][0] as string;
    expect(sql).toContain("'TICK'");
    expect(sql).not.toContain("'HOJD'");
  });
});
