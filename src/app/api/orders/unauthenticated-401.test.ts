import { describe, expect, it, vi } from "vitest";
import { UnauthenticatedError } from "@/server/auth/errors";

vi.mock("@/server/auth/context", () => ({
  getCurrentUser: vi.fn().mockRejectedValue(new UnauthenticatedError()),
}));
vi.mock("@/server/auth/scope", () => ({ getAuthorizedScope: vi.fn() }));

import { GET as orderGet } from "./[id]/route";

describe("orders API unauthenticated responses", () => {
  it("GET /api/orders/[id] responde 401 y no 500 cuando no hay sesión", async () => {
    const res = await orderGet(new Request("https://test/api/orders/13"), {
      params: Promise.resolve({ id: "13" }),
    });
    expect(res.status).toBe(401);
  });
});
