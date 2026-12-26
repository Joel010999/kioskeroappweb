import type { AuthorizationContext, AuthorizationMembership } from "./context";

export type AuthorizedOrder = { organizationId: number | null; originBranchId: number | null; destinationBranchId: number | null };

function membership(context: AuthorizationContext, branchId: number, role?: AuthorizationMembership["role"]) {
  return context.userActive && context.memberships.some((item) => item.active && item.branchId === branchId && (!role || item.role === role));
}

function belongsToOrganization(context: AuthorizationContext, order: AuthorizedOrder) { return order.organizationId === context.organizationId; }

export function canAccessBranch(context: AuthorizationContext, branchId: number) { return membership(context, branchId); }
export function canOperateBranch(context: AuthorizationContext, branchId: number) { return membership(context, branchId); }
export function canViewOrder(context: AuthorizationContext, order: AuthorizedOrder) {
  if (!belongsToOrganization(context, order)) return false;
  return (order.originBranchId !== null && membership(context, order.originBranchId, "PV_OPERATOR")) || (order.destinationBranchId !== null && membership(context, order.destinationBranchId, "WAREHOUSE_OPERATOR"));
}
export function canModifyOrder(context: AuthorizationContext, order: AuthorizedOrder) { return canViewOrder(context, order); }
export function canConfirmReplenishment(context: AuthorizationContext, originBranchId: number) { return membership(context, originBranchId, "PV_OPERATOR"); }
// QA-002: el stock del depósito solo lo puede cargar un operador del depósito (sucursal 1),
// nunca un operador de punto de venta — antes cualquier usuario autenticado podía sobrescribirlo.
export function canManageDepotStock(context: AuthorizationContext, depotBranchId: number) { return context.userActive && membership(context, depotBranchId, "WAREHOUSE_OPERATOR"); }
// QA-003: el código de vinculación de WhatsApp es un secreto de infraestructura — con él
// cualquiera puede enlazar la sesión del bot a otro teléfono. El esquema de roles actual no
// tiene ADMIN (CHECK: solo PV_OPERATOR/WAREHOUSE_OPERATOR); hasta que exista, la
// administración de plataforma queda restringida al operario del depósito, el rol operativo
// de mayor confianza. Antes cualquier usuario autenticado (incluido un PV) podía leerlo.
export function canAdministerPlatform(context: AuthorizationContext, depotBranchId: number) { return canManageDepotStock(context, depotBranchId); }
export function canPrepareOrder(context: AuthorizationContext, order: AuthorizedOrder) { return belongsToOrganization(context, order) && order.destinationBranchId !== null && membership(context, order.destinationBranchId, "WAREHOUSE_OPERATOR"); }
export function canDispatchOrder(context: AuthorizationContext, order: AuthorizedOrder) { return canPrepareOrder(context, order); }
export function canReceiveOrder(context: AuthorizationContext, order: AuthorizedOrder) { return belongsToOrganization(context, order) && order.originBranchId !== null && membership(context, order.originBranchId, "PV_OPERATOR"); }
