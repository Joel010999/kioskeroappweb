import { describe, expect, it, vi } from "vitest";

// ── Hoisted mocks ──────────────────────────────────────────────────────
const { mockConfirm } = vi.hoisted(() => ({
  mockConfirm: vi
    .fn()
    .mockResolvedValue({ id: 1, created: true }),
}));

vi.mock("@/server/orders/internal-replenishment", () => ({
  confirmInternalReplenishment: mockConfirm,
}));
vi.mock("@/server/auth/scope", () => ({
  getAuthorizedScope: vi.fn().mockResolvedValue({
    context: { userId: 1, organizationId: 1 },
    scope: { organizationId: 1, branchId: 2, sourceId: "src-1" },
  }),
}));
vi.mock("@/server/auth/sources", () => ({
  getSourceForBranch: vi.fn().mockResolvedValue("depot-src"),
}));
vi.mock("@/server/auth/policies", () => ({
  canConfirmReplenishment: vi.fn().mockReturnValue(true),
}));
vi.mock("@/server/analytics/weekly-replenishment", () => ({
  DEPOT_BRANCH_ID: 1,
}));

import { POST } from "./route";

// ── Helpers ────────────────────────────────────────────────────────────
function makeRequest(body: unknown) {
  return new Request(
    "http://localhost/api/replenishment/weekly/confirm",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

// ── Test ⑩ ─────────────────────────────────────────────────────────────
describe("POST /api/replenishment/weekly/confirm – idempotency_token validation", () => {
  it("returns 400 when idempotency_token is missing", async () => {
    const response = await POST(
      makeRequest({
        branch_id: 2,
        planning_date: "2026-09-27",
        items: [{ article_id: 100, requested_quantity: 10 }],
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain("idempotency_token");
  });

  it("returns 400 when idempotency_token is not a string", async () => {
    const response = await POST(
      makeRequest({
        branch_id: 2,
        planning_date: "2026-09-27",
        items: [{ article_id: 100, requested_quantity: 10 }],
        idempotency_token: 12345,
      }),
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toContain("idempotency_token");
  });

  it("does not return 500 for missing token", async () => {
    const response = await POST(
      makeRequest({
        branch_id: 2,
        planning_date: "2026-09-27",
        items: [{ article_id: 100, requested_quantity: 10 }],
      }),
    );
    expect(response.status).not.toBe(500);
  });

  it("passes targetSupplier to confirmInternalReplenishment when supplier is provided", async () => {
    mockConfirm.mockResolvedValueOnce({ id: 10, created: true });
    const response = await POST(
      makeRequest({
        branch_id: 2,
        planning_date: "2026-09-27",
        items: [{ article_id: 100, requested_quantity: 10 }],
        idempotency_token: "tok-123",
        supplier: "50350",
      }),
    );
    expect(response.status).toBe(200);
    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({
        targetSupplier: "50350",
      }),
    );
  });
});

describe("POST /api/replenishment/weekly/confirm – existing weekly order conflict", () => {
  it("returns 409 ORDER_ALREADY_EXISTS when another order already covers the week", async () => {
    mockConfirm.mockResolvedValueOnce({ id: 77, created: false, conflict: "EXISTING_WEEKLY_ORDER" });
    const response = await POST(
      makeRequest({
        branch_id: 2,
        planning_date: "2026-09-27",
        items: [{ article_id: 100, requested_quantity: 10 }],
        idempotency_token: "tok",
      }),
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toBe("ORDER_ALREADY_EXISTS");
    expect(body.order_id).toBe(77);
  });

  it("keeps 200 for an idempotent retry of the same confirmation", async () => {
    mockConfirm.mockResolvedValueOnce({ id: 77, created: false });
    const response = await POST(
      makeRequest({
        branch_id: 2,
        planning_date: "2026-09-27",
        items: [{ article_id: 100, requested_quantity: 10 }],
        idempotency_token: "tok",
      }),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.created).toBe(false);
  });
});
