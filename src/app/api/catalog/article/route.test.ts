import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/server/auth/context";
import { ForbiddenError } from "@/server/auth/errors";

const { getAuthorizedScope, query } = vi.hoisted(() => ({
  getAuthorizedScope: vi.fn(),
  query: vi.fn(),
}));

vi.mock("@/server/auth/scope", () => ({ getAuthorizedScope }));
vi.mock("@/server/db/client", () => ({ query, withTransaction: vi.fn() }));

import { GET } from "./route";

const pvCentro: AuthorizationContext = {
  userId: 10,
  organizationId: 1,
  userActive: true,
  memberships: [{ branchId: 2, role: "PV_OPERATOR", active: true }],
};

const warehouseDepot: AuthorizationContext = {
  userId: 11,
  organizationId: 1,
  userActive: true,
  memberships: [{ branchId: 1, role: "WAREHOUSE_OPERATOR", active: true }],
};

describe("GET /api/catalog/article", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getAuthorizedScope.mockResolvedValue({
      context: pvCentro,
      scope: { organizationId: 1, sourceId: "staging_centro", branchId: 2 },
    });
    query.mockResolvedValue({
      rows: [
        {
          article_id: 2222,
          description: "ACEITE CAÑUELAS 900CC",
          unit_measure: "UN",
          is_active: true,
        },
      ],
    });
  });

  it("returns the minimal article payload for an authorized PV branch", async () => {
    const response = await GET(new Request("https://app.test/api/catalog/article?article_id=2222&branch_id=2"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      article_id: 2222,
      description: "ACEITE CAÑUELAS 900CC",
      unit_measure: "UN",
      is_active: true,
    });
    expect(getAuthorizedScope).toHaveBeenCalledWith(expect.any(URLSearchParams));
    const scopedParams = getAuthorizedScope.mock.calls[0][0] as URLSearchParams;
    expect(scopedParams.get("branch_id")).toBe("2");
    expect(query).toHaveBeenCalledWith(expect.stringContaining("AND p.is_present = true"), [1, "staging_centro", 2, 2222]);
  });

  it("allows the warehouse operator to look up the depot catalog scope", async () => {
    getAuthorizedScope.mockResolvedValue({
      context: warehouseDepot,
      scope: { organizationId: 1, sourceId: "staging_deposito", branchId: 1 },
    });

    const response = await GET(new Request("https://app.test/api/catalog/article?article_id=2222&branch_id=1"));

    expect(response.status).toBe(200);
    expect(query).toHaveBeenCalledWith(expect.any(String), [1, "staging_deposito", 1, 2222]);
  });

  it("returns 404 when the article is not present in that branch catalog", async () => {
    query.mockResolvedValue({ rows: [] });

    const response = await GET(new Request("https://app.test/api/catalog/article?article_id=999&branch_id=2"));

    expect(response.status).toBe(404);
  });

  it("validates article_id before touching the database", async () => {
    const missing = await GET(new Request("https://app.test/api/catalog/article?branch_id=2"));
    expect(missing.status).toBe(400);

    const invalid = await GET(new Request("https://app.test/api/catalog/article?article_id=abc&branch_id=2"));
    expect(invalid.status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it("propagates branch authorization failures as 403", async () => {
    getAuthorizedScope.mockRejectedValueOnce(new ForbiddenError("You cannot access this branch."));

    const response = await GET(new Request("https://app.test/api/catalog/article?article_id=2222&branch_id=3"));

    expect(response.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });
});
