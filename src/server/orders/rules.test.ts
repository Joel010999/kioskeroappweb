import { describe, expect, it } from "vitest";
import { canEditOrder, cancellationRejectionMessage, isOperationalQuantityValid, isValidQuantity, orderStatuses, transitionEvent } from "./rules";

describe("order rules", () => {
  it("permits only the defined lifecycle transitions", () => {
    expect(transitionEvent("DRAFT", "CONFIRMED")).toBe("ORDER_CONFIRMED");
    expect(transitionEvent("CONFIRMED", "IN_PREPARATION")).toBe("ORDER_IN_PREPARATION");
    expect(transitionEvent("DISPATCHED", "COMPLETED")).toBe("ORDER_COMPLETED");
    expect(transitionEvent("DRAFT", "DISPATCHED")).toBeNull();
    expect(transitionEvent("COMPLETED", "CANCELLED")).toBeNull();
  });
  it("allows cancellation only before preparation", () => {
    expect(transitionEvent("DRAFT", "CANCELLED")).toBe("ORDER_CANCELLED");
    expect(transitionEvent("CONFIRMED", "CANCELLED")).toBe("ORDER_CANCELLED");
    expect(transitionEvent("IN_PREPARATION", "CANCELLED")).toBeNull();
  });
  it("QA-051: allows cancellation exclusively from DRAFT and CONFIRMED across the whole status matrix", () => {
    // Regla confirmada por Mónica/Lorenzo: una vez que depósito comienza la preparación
    // (IN_PREPARATION) — y en cualquier estado posterior — la cancelación está prohibida
    // porque el trabajo de armado ya empezó y no se tira.
    const cancellable = orderStatuses.filter((status) => transitionEvent(status, "CANCELLED") !== null);
    expect(cancellable).toEqual(["DRAFT", "CONFIRMED"]);
    const forbidden = orderStatuses.filter((status) => status !== "DRAFT" && status !== "CONFIRMED");
    expect(forbidden.length).toBeGreaterThan(0);
    for (const status of forbidden) expect(transitionEvent(status, "CANCELLED")).toBeNull();
  });
  it("QA-051: explains the cancellation rejection in clear Spanish per terminal state", () => {
    expect(cancellationRejectionMessage("IN_PREPARATION")).toBe("El pedido ya está en preparación en el depósito y no puede cancelarse.");
    expect(cancellationRejectionMessage("PARTIALLY_PREPARED")).toBe("El pedido ya está en preparación en el depósito y no puede cancelarse.");
    expect(cancellationRejectionMessage("PREPARED")).toBe("El pedido ya está en preparación en el depósito y no puede cancelarse.");
    expect(cancellationRejectionMessage("DISPATCHED")).toBe("El pedido ya fue despachado por el depósito y no puede cancelarse.");
    expect(cancellationRejectionMessage("PARTIALLY_RECEIVED")).toBe("El pedido ya fue despachado por el depósito y no puede cancelarse.");
    expect(cancellationRejectionMessage("RECEIVED_BY_WAREHOUSE")).toBe("El pedido ya fue recibido por el depósito y no puede cancelarse.");
    expect(cancellationRejectionMessage("COMPLETED")).toBe("El pedido ya está completado y no puede cancelarse.");
    expect(cancellationRejectionMessage("CANCELLED")).toBe("El pedido ya está cancelado.");
    // Todo estado del ciclo tiene una explicación legible — nunca un mensaje técnico en inglés.
    for (const status of orderStatuses) expect(cancellationRejectionMessage(status)).toMatch(/^El pedido/);
  });
  it("allows edits only in draft and validates quantities", () => {
    expect(canEditOrder("DRAFT")).toBe(true); expect(canEditOrder("CONFIRMED")).toBe(false);
    expect(isValidQuantity(0)).toBe(true); expect(isValidQuantity(2.5)).toBe(true);
    expect(isValidQuantity(-1)).toBe(false); expect(isValidQuantity(Number.NaN)).toBe(false);
  });
  it("enforces the approved, prepared, dispatched and received quantity limits", () => {
    expect(isOperationalQuantityValid(8, 10)).toBe(true);
    expect(isOperationalQuantityValid(10, 10)).toBe(true);
    expect(isOperationalQuantityValid(11, 10)).toBe(false);
    expect(isOperationalQuantityValid(-1, 10)).toBe(false);
  });
  it("rejects operational transitions outside the depot flow", () => {
    expect(transitionEvent("DRAFT", "IN_PREPARATION")).toBeNull();
    expect(transitionEvent("CONFIRMED", "DISPATCHED")).toBeNull();
    expect(transitionEvent("CONFIRMED", "COMPLETED")).toBeNull();
    expect(transitionEvent("IN_PREPARATION", "CANCELLED")).toBeNull();
    expect(transitionEvent("IN_PREPARATION", "DISPATCHED")).toBe("ORDER_DISPATCHED");
    expect(transitionEvent("DISPATCHED", "COMPLETED")).toBe("ORDER_COMPLETED");
  });
});
