import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthorizationContext } from "@/server/auth/context";
import { RequestValidationError } from "@/server/validation/request";

const {
  changeStatus,
  fulfillOrder,
  getOrder,
  getCurrentUser,
  getAuthorizedScope,
} = vi.hoisted(() => ({
  changeStatus: vi.fn(),
  fulfillOrder: vi.fn(),
  getOrder: vi.fn(),
  getCurrentUser: vi.fn(),
  getAuthorizedScope: vi.fn(),
}));

vi.mock("@/server/orders/repository", () => ({
  changeStatus,
  fulfillOrder,
  getOrder,
}));
vi.mock("@/server/auth/context", () => ({
  getCurrentUser,
}));
vi.mock("@/server/auth/scope", () => ({
  getAuthorizedScope,
}));

import { POST } from "./route";

const pv1: AuthorizationContext = {
  userId: 101,
  organizationId: 1,
  userActive: true,
  memberships: [{ branchId: 2, role: "PV_OPERATOR", active: true }],
};
const warehouse: AuthorizationContext = {
  userId: 103,
  organizationId: 1,
  userActive: true,
  memberships: [{ branchId: 1, role: "WAREHOUSE_OPERATOR", active: true }],
};

const pv1Scope = { organizationId: 1, sourceId: "pv1", branchId: 2 };

function orderInStatus(status: string) {
  return {
    id: 13,
    organization_id: 1,
    origin_branch_id: 2,
    destination_branch_id: 1,
    status,
  };
}

function postCancel(id = "13") {
  return POST(new Request(`http://localhost/api/orders/${id}/cancel`), {
    params: Promise.resolve({ id, action: "cancel" }),
  });
}

describe("POST /api/orders/[id]/cancel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCurrentUser.mockResolvedValue(pv1);
    getAuthorizedScope.mockResolvedValue({ context: pv1, scope: pv1Scope });
    getOrder.mockResolvedValue(orderInStatus("DRAFT"));
    changeStatus.mockResolvedValue(undefined);
  });

  it.each(["DRAFT", "CONFIRMED"])(
    "QA-051: cancela un pedido en estado %s y responde 200",
    async (status) => {
      getOrder.mockResolvedValue(orderInStatus(status));

      const response = await postCancel();

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, status: "CANCELLED" });
      expect(changeStatus).toHaveBeenCalledWith(pv1Scope, 13, "CANCELLED", "101");
    },
  );

  it("QA-051: un cancel rechazado desde IN_PREPARATION responde 400 con el mensaje claro en español y no 500", async () => {
    getOrder.mockResolvedValue(orderInStatus("IN_PREPARATION"));
    changeStatus.mockRejectedValue(
      new RequestValidationError("El pedido ya está en preparación en el depósito y no puede cancelarse."),
    );

    const response = await postCancel();

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "El pedido ya está en preparación en el depósito y no puede cancelarse.",
    });
  });

  it("QA-051: un cancel rechazado desde DISPATCHED responde 400 con el mensaje claro en español y no 500", async () => {
    getOrder.mockResolvedValue(orderInStatus("DISPATCHED"));
    changeStatus.mockRejectedValue(
      new RequestValidationError("El pedido ya fue despachado por el depósito y no puede cancelarse."),
    );

    const response = await postCancel();

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "El pedido ya fue despachado por el depósito y no puede cancelarse.",
    });
  });

  it("el depósito no puede cancelar pedidos aunque pueda verlos (QA-022/QA-034)", async () => {
    getCurrentUser.mockResolvedValue(warehouse);
    getAuthorizedScope.mockResolvedValue({
      context: warehouse,
      scope: { organizationId: 1, sourceId: "depot", branchId: 1 },
    });
    getOrder.mockResolvedValue(orderInStatus("CONFIRMED"));

    const response = await postCancel();

    expect(response.status).toBe(403);
    expect(changeStatus).not.toHaveBeenCalled();
  });

  it("un pedido de otra sucursal responde 404 y nunca llega a la transición", async () => {
    getOrder.mockResolvedValue({
      ...orderInStatus("CONFIRMED"),
      origin_branch_id: 3,
    });

    const response = await postCancel();

    expect(response.status).toBe(404);
    expect(changeStatus).not.toHaveBeenCalled();
  });
});
