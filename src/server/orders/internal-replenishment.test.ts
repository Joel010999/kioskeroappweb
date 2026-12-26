import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────
const {
  mockQuery,
  mockWithTransaction,
  mockGetWeeklyReplenishment,
  mockDepotArticleIds,
} = vi.hoisted(() => {
  const mockQuery = vi.fn();
  return {
    mockQuery,
    mockWithTransaction: vi.fn(
      (
        fn: (client: { query: typeof mockQuery }) => Promise<unknown>,
      ) => fn({ query: mockQuery }),
    ),
    mockGetWeeklyReplenishment: vi.fn(),
    mockDepotArticleIds: vi.fn((items: unknown[]) => items),
  };
});

vi.mock("@/server/db/client", () => ({
  withTransaction: mockWithTransaction,
}));
vi.mock("@/server/analytics/weekly-replenishment", () => ({
  DEPOT_BRANCH_ID: 1,
  getWeeklyReplenishment: mockGetWeeklyReplenishment,
}));
vi.mock("@/server/supply/branch-supply-rules", () => ({
  depotArticleIds: mockDepotArticleIds,
}));

import { confirmInternalReplenishment } from "./internal-replenishment";

// ── Fixtures ───────────────────────────────────────────────────────────
const scope = { organizationId: 1, branchId: 2, sourceId: "src-1" };

const baseInput = {
  scope,
  depotSourceId: "depot-src",
  planningDate: "2026-09-27",
  items: [{ article_id: 100, requested_quantity: 10 }],
  actorId: "user-1",
  idempotencyToken: "tok-aaa-bbb",
};

const projectionItem = {
  article_id: 100,
  description: "Test Product",
  suggested_quantity: 10,
  stock_current: 5,
  target_stock: 15,
  status: "SUGGESTION_AVAILABLE",
  weekly_demand: 7,
  supplier_code: "SUP1",
  classification_code: "CL1",
  unit_measure: "UN",
};

// ── Helper to configure mockQuery per scenario ─────────────────────────
function setupQuery(opts: {
  idempotencyHit?: string;
  activeHit?: string;
  insertedId?: string;
} = {}) {
  mockQuery.mockImplementation((sql: string) => {
    if (sql.includes("branch_product_supply_rules"))
      return Promise.resolve({
        rows: [{ article_id: 100, supply_mode: "DEPOT" }],
      });
    if (sql.includes("idempotency_key=$1"))
      return Promise.resolve({
        rows: opts.idempotencyHit ? [{ id: opts.idempotencyHit }] : [],
      });
    if (
      sql.includes("order_type='INTERNAL_REPLENISHMENT'") &&
      !sql.includes("INSERT")
    )
      return Promise.resolve({
        rows: opts.activeHit ? [{ id: opts.activeHit }] : [],
      });
    if (sql.includes("INSERT INTO orders"))
      return Promise.resolve({
        rows: [{ id: opts.insertedId ?? "42" }],
      });
    // order_events, order_items
    return Promise.resolve({ rows: [] });
  });
}

// ── Tests ──────────────────────────────────────────────────────────────
describe("confirmInternalReplenishment – idempotency token", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetWeeklyReplenishment.mockResolvedValue({
      items: [projectionItem],
    });
    mockDepotArticleIds.mockImplementation((items: unknown[]) => items);
  });

  // ① Same token twice → single order
  it("creates one order even if the same token is sent twice", async () => {
    setupQuery({ insertedId: "50" });
    const first = await confirmInternalReplenishment(baseInput);
    expect(first).toEqual({ id: 50, created: true });

    setupQuery({ idempotencyHit: "50" });
    const second = await confirmInternalReplenishment(baseInput);
    expect(second).toEqual({ id: 50, created: false });
  });

  // ② Second request with same token → returns existing, created=false
  it("returns the existing order with created=false on idempotency hit", async () => {
    setupQuery({ idempotencyHit: "99" });
    const result = await confirmInternalReplenishment(baseInput);
    expect(result).toEqual({ id: 99, created: false });

    const inserts = mockQuery.mock.calls.filter(
      (call: any[]) => call[0].includes("INSERT INTO orders"),
    );
    expect(inserts).toHaveLength(0);
  });

  // ③ Different token after COMPLETED → new order allowed
  it("allows a new order with a fresh token when no active order exists (post-COMPLETED)", async () => {
    setupQuery({ insertedId: "101" });
    const result = await confirmInternalReplenishment({
      ...baseInput,
      idempotencyToken: "fresh-after-completed",
    });
    expect(result).toEqual({ id: 101, created: true });
  });

  // ④ Different token after CANCELLED → new order allowed
  it("allows a new order with a fresh token when no active order exists (post-CANCELLED)", async () => {
    setupQuery({ insertedId: "102" });
    const result = await confirmInternalReplenishment({
      ...baseInput,
      idempotencyToken: "fresh-after-cancelled",
    });
    expect(result).toEqual({ id: 102, created: true });
  });

  // ⑤⑥⑦⑧ Active orders block a second request
  it.each([
    ["DRAFT", "200"],
    ["CONFIRMED", "201"],
    ["IN_PREPARATION", "202"],
    ["DISPATCHED", "203"],
  ])(
    "blocks when an active %s order exists",
    async (_status, id) => {
      setupQuery({ activeHit: id });
      const result = await confirmInternalReplenishment(baseInput);
      expect(result).toEqual({ id: Number(id), created: false, conflict: "EXISTING_WEEKLY_ORDER" });
    },
  );

  it("does not mark an idempotency retry as a conflict", async () => {
    setupQuery({ idempotencyHit: "99" });
    const result = await confirmInternalReplenishment(baseInput);
    expect(result).toEqual({ id: 99, created: false });
    expect(result).not.toHaveProperty("conflict");
  });

  // ⑨ Two articles → same consolidated order
  it("consolidates two articles into one order", async () => {
    const twoItems = [
      { ...projectionItem, article_id: 100 },
      { ...projectionItem, article_id: 200, description: "Second Product" },
    ];
    mockGetWeeklyReplenishment.mockResolvedValue({ items: twoItems });

    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes("branch_product_supply_rules"))
        return Promise.resolve({
          rows: [
            { article_id: 100, supply_mode: "DEPOT" },
            { article_id: 200, supply_mode: "DEPOT" },
          ],
        });
      if (sql.includes("idempotency_key=$1"))
        return Promise.resolve({ rows: [] });
      if (
        sql.includes("order_type='INTERNAL_REPLENISHMENT'") &&
        !sql.includes("INSERT")
      )
        return Promise.resolve({ rows: [] });
      if (sql.includes("INSERT INTO orders"))
        return Promise.resolve({ rows: [{ id: "300" }] });
      return Promise.resolve({ rows: [] });
    });

    const result = await confirmInternalReplenishment({
      ...baseInput,
      items: [
        { article_id: 100, requested_quantity: 5 },
        { article_id: 200, requested_quantity: 8 },
      ],
    });
    expect(result).toEqual({ id: 300, created: true });

    const orderInserts = mockQuery.mock.calls.filter(
      (call: any[]) => call[0].includes("INSERT INTO orders"),
    );
    expect(orderInserts).toHaveLength(1);

    const itemInserts = mockQuery.mock.calls.filter(
      (call: any[]) => call[0].includes("INSERT INTO order_items"),
    );
    expect(itemInserts).toHaveLength(2);
  });

  // Bonus: verify dynamic key format is used
  it("builds the idempotency key from the token, not from static fields", async () => {
    setupQuery({ insertedId: "400" });
    await confirmInternalReplenishment({
      ...baseInput,
      idempotencyToken: "my-unique-uuid",
    });

    const insertCall = mockQuery.mock.calls.find(
      (call: any[]) => call[0].includes("INSERT INTO orders"),
    );
    expect(insertCall).toBeDefined();
    const params = insertCall![1] as unknown[];
    expect(params).toContain(
      "internal-replenishment:1:2:2026-09-27:GENERAL:my-unique-uuid",
    );
  });

  it("takes a weekly advisory lock scoped by org, branch, depot and planning date", async () => {
    setupQuery({ insertedId: "401" });
    await confirmInternalReplenishment(baseInput);

    const lockCall = mockQuery.mock.calls.find((call: any[]) =>
      call[0].includes("pg_advisory_xact_lock"),
    );
    expect(lockCall).toBeDefined();
    expect(lockCall![1]).toEqual(["internal-replenishment:1:2:1:2026-09-27"]);
  });

  // Race condition fix test
  it("ON CONFLICT - INSERT returns empty, fallback SELECT finds existing order", async () => {
    mockQuery.mockImplementation((sql: string) => {
      if (sql.includes("branch_product_supply_rules"))
        return Promise.resolve({ rows: [{ article_id: 100, supply_mode: "DEPOT" }] });
      if (sql.includes("idempotency_key=$1")) // fast path
        return Promise.resolve({ rows: [] });
      if (sql.includes("order_type='INTERNAL_REPLENISHMENT'") && !sql.includes("INSERT"))
        return Promise.resolve({ rows: [] });
      if (sql.includes("INSERT INTO orders"))
        return Promise.resolve({ rows: [] }); // ON CONFLICT DO NOTHING
      if (sql.includes("idempotency_key = $1")) // fallback SELECT
        return Promise.resolve({ rows: [{ id: "555" }] });
      return Promise.resolve({ rows: [] });
    });

    const result = await confirmInternalReplenishment(baseInput);
    expect(result).toEqual({ id: 555, created: false });

    // Validate that items/events were NOT created
    const itemInserts = mockQuery.mock.calls.filter((call: any[]) => call[0].includes("INSERT INTO order_items"));
    expect(itemInserts).toHaveLength(0);

    const eventInserts = mockQuery.mock.calls.filter((call: any[]) => call[0].includes("INSERT INTO order_events"));
    expect(eventInserts).toHaveLength(0);
  });

  describe("supplier scope validation", () => {
    it("rejects confirmation if an item belongs to a different supplier than targetSupplier", async () => {
      mockGetWeeklyReplenishment.mockResolvedValueOnce({
        items: [
          { ...projectionItem, article_id: 100, supplier_code: "60642" },
        ],
      });

      await expect(
        confirmInternalReplenishment({
          ...baseInput,
          targetSupplier: "50350",
          items: [{ article_id: 100, requested_quantity: 5 }],
        }),
      ).rejects.toThrow(/pertenece al proveedor 60642 y no puede confirmarse en un pedido del proveedor 50350/);
    });

    it("allows confirmation when items match targetSupplier and registers supplier in notes & event metadata", async () => {
      setupQuery({ insertedId: "777" });
      mockGetWeeklyReplenishment.mockResolvedValueOnce({
        items: [
          { ...projectionItem, article_id: 100, supplier_code: "50350" },
        ],
      });

      const result = await confirmInternalReplenishment({
        ...baseInput,
        targetSupplier: "50350",
        items: [{ article_id: 100, requested_quantity: 5 }],
      });

      expect(result).toEqual({ id: 777, created: true });

      const insertCall = mockQuery.mock.calls.find(
        (call: any[]) => call[0].includes("INSERT INTO orders"),
      );
      expect(insertCall).toBeDefined();
      expect(insertCall![1]).toContain("Solicitud semanal PV a depósito - Proveedor 50350");

      const eventCall = mockQuery.mock.calls.find(
        (call: any[]) => call[0].includes("INSERT INTO order_events"),
      );
      expect(eventCall).toBeDefined();
      expect(eventCall![1][1]).toContain('"supplier":"50350"');
      expect(eventCall![1][1]).toContain('"scope":"SUPPLIER"');
    });

    it("registers general order in notes and event metadata when targetSupplier is omitted", async () => {
      setupQuery({ insertedId: "888" });
      mockGetWeeklyReplenishment.mockResolvedValueOnce({
        items: [
          { ...projectionItem, article_id: 100, supplier_code: "60642" },
        ],
      });

      const result = await confirmInternalReplenishment({
        ...baseInput,
        items: [{ article_id: 100, requested_quantity: 5 }],
      });

      expect(result).toEqual({ id: 888, created: true });

      const insertCall = mockQuery.mock.calls.find(
        (call: any[]) => call[0].includes("INSERT INTO orders"),
      );
      expect(insertCall![1]).toContain("Solicitud semanal PV a depósito - Pedido General");
      expect(insertCall![1][8]).toBeNull();
    });
  });

  describe("supplier-scoped weekly orders", () => {
    function setupSupplierConflict(
      activeSupplier: string,
      insertedId = "301",
    ) {
      mockQuery.mockImplementation((sql: string, values?: unknown[]) => {
        if (sql.includes("branch_product_supply_rules"))
          return Promise.resolve({
            rows: [{ article_id: 100, supply_mode: "DEPOT" }],
          });
        if (sql.includes("idempotency_key=$1"))
          return Promise.resolve({ rows: [] });
        if (
          sql.includes("order_type='INTERNAL_REPLENISHMENT'") &&
          !sql.includes("INSERT")
        ) {
          // An active order exists for `activeSupplier`; a GENERAL lookup
          // (no $5 param) also conflicts with it.
          const conflicts =
            values === undefined ||
            values.length === 4 ||
            values[4] === activeSupplier;
          return Promise.resolve({ rows: conflicts ? [{ id: "300" }] : [] });
        }
        if (sql.includes("INSERT INTO orders"))
          return Promise.resolve({ rows: [{ id: insertedId }] });
        return Promise.resolve({ rows: [] });
      });
    }

    const activeLookupCall = () =>
      mockQuery.mock.calls.find(
        (call: any[]) =>
          call[0].includes("order_type='INTERNAL_REPLENISHMENT'") &&
          !call[0].includes("INSERT"),
      );

    it("creates a new order for supplier B when only supplier A is active", async () => {
      setupSupplierConflict("50350", "301");
      mockGetWeeklyReplenishment.mockResolvedValueOnce({
        items: [
          { ...projectionItem, article_id: 100, supplier_code: "600207" },
        ],
      });

      const result = await confirmInternalReplenishment({
        ...baseInput,
        targetSupplier: "600207",
        items: [{ article_id: 100, requested_quantity: 5 }],
      });

      expect(result).toEqual({ id: 301, created: true });

      const lookup = activeLookupCall();
      expect(lookup).toBeDefined();
      expect(lookup![0]).toContain(
        "target_supplier IS NULL OR target_supplier=$5",
      );
      expect(lookup![1]).toEqual([1, 2, 1, "2026-09-27", "600207"]);
    });

    it("conflicts when the same supplier already has an active order", async () => {
      setupSupplierConflict("50350");
      mockGetWeeklyReplenishment.mockResolvedValueOnce({
        items: [
          { ...projectionItem, article_id: 100, supplier_code: "50350" },
        ],
      });

      const result = await confirmInternalReplenishment({
        ...baseInput,
        targetSupplier: "50350",
        items: [{ article_id: 100, requested_quantity: 5 }],
      });

      expect(result).toEqual({
        id: 300,
        created: false,
        conflict: "EXISTING_WEEKLY_ORDER",
      });
    });

    it("blocks a GENERAL order when any supplier order is active", async () => {
      setupSupplierConflict("50350");
      const result = await confirmInternalReplenishment(baseInput);
      expect(result).toEqual({
        id: 300,
        created: false,
        conflict: "EXISTING_WEEKLY_ORDER",
      });

      const lookup = activeLookupCall();
      expect(lookup![0]).not.toContain("target_supplier");
      expect(lookup![1]).toEqual([1, 2, 1, "2026-09-27"]);
    });

    it("persists target_supplier and scopes the idempotency key by supplier", async () => {
      setupSupplierConflict("50350", "302");
      mockGetWeeklyReplenishment.mockResolvedValueOnce({
        items: [
          { ...projectionItem, article_id: 100, supplier_code: "600207" },
        ],
      });

      const result = await confirmInternalReplenishment({
        ...baseInput,
        targetSupplier: "600207",
        items: [{ article_id: 100, requested_quantity: 5 }],
      });

      expect(result).toEqual({ id: 302, created: true });

      const insertCall = mockQuery.mock.calls.find((call: any[]) =>
        call[0].includes("INSERT INTO orders"),
      );
      expect(insertCall).toBeDefined();
      expect(insertCall![0]).toContain("target_supplier");
      const params = insertCall![1] as unknown[];
      expect(params[8]).toBe("600207");
      expect(params).toContain(
        "internal-replenishment:1:2:2026-09-27:600207:tok-aaa-bbb",
      );
    });
  });
});
