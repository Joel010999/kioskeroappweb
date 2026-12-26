import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canManageDepotStock } from "./policies";
import type { AuthorizationContext } from "./context";

function ctx(memberships: Array<{ branchId: number; role: string; active: boolean }>): AuthorizationContext {
  return {
    userId: 1,
    organizationId: 1,
    userActive: true,
    memberships: memberships.map((m) => ({ ...m, active: m.active })),
  } as never;
}

describe("QA-001/002: control de acceso a la carga de stock de depósito", () => {
  it("un operario de depósito (WAREHOUSE_OPERATOR en sucursal 1) puede cargar stock", () => {
    expect(canManageDepotStock(ctx([{ branchId: 1, role: "WAREHOUSE_OPERATOR", active: true }]), 1)).toBe(true);
  });

  it("un operador de punto de venta NO puede sobrescribir el stock del depósito", () => {
    // El defecto confirmado: cualquier PV_OPERATOR autenticado podía pisar el snapshot.
    expect(canManageDepotStock(ctx([{ branchId: 2, role: "PV_OPERATOR", active: true }]), 1)).toBe(false);
  });

  it("un PV_OPERATOR aunque sea miembro de la sucursal 1 tampoco puede (requiere rol de depósito)", () => {
    expect(canManageDepotStock(ctx([{ branchId: 1, role: "PV_OPERATOR", active: true }]), 1)).toBe(false);
  });

  it("una membresía inactiva de depósito no habilita la carga", () => {
    expect(canManageDepotStock(ctx([{ branchId: 1, role: "WAREHOUSE_OPERATOR", active: false }]), 1)).toBe(false);
  });

  it("la página /deposit/upload exige contexto autorizado y rol de depósito en el servidor", () => {
    const page = readFileSync(join(process.cwd(), "src/app/deposit/upload/page.tsx"), "utf8");
    // Antes era un client component puro sin chequeo — accesible sin login en producción.
    expect(page).not.toContain('"use client"');
    expect(page).toContain("getAuthorizedContext");
    expect(page).toContain("canManageDepotStock");
    expect(page).toContain("ForbiddenError");
  });

  it("el endpoint POST /api/snapshots rechaza sin rol de depósito antes de procesar el archivo", () => {
    const route = readFileSync(join(process.cwd(), "src/app/api/snapshots/route.ts"), "utf8");
    expect(route).toContain("canManageDepotStock");
    expect(route).toContain("ForbiddenError");
    // El chequeo ocurre antes de leer el formData (no se procesa nada del archivo).
    expect(route.indexOf("canManageDepotStock")).toBeLessThan(route.indexOf("request.formData()"));
  });
});
