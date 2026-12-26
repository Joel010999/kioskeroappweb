import type { CompleteInventoryResult, InventoryReportItem, ProductStockItem } from "./queries";
import type { BranchTarget } from "./types";
import type { Order } from "@/server/orders/repository";
import { formatRubroLabel } from "./router";
import {
  formatBuenosAiresDate,
  formatBuenosAiresDateTime,
  type BranchProvenance,
} from "@/server/inventory/freshness";

export const WHATSAPP_PAGE_SIZE = 10;

export type PaginationOptions = {
  page: number;
  pageSize: number;
  totalCount: number;
  showAll?: boolean;
};

export function splitWhatsAppMessage(text: string, maxLength = 3500): string[] {
  if (text.length <= maxLength) return [text];
  const chunks: string[] = [];
  const paragraphs = text.split("\n\n");
  let current = "";

  const pushCurrent = () => {
    if (current.trim()) {
      chunks.push(current.trim());
    }
    current = "";
  };

  for (const para of paragraphs) {
    if (para.length > maxLength) {
      pushCurrent();
      const lines = para.split("\n");
      let lineBuf = "";
      for (const line of lines) {
        if ((lineBuf ? `${lineBuf}\n${line}` : line).length > maxLength) {
          if (lineBuf.trim()) chunks.push(lineBuf.trim());
          lineBuf = line;
        } else {
          lineBuf = lineBuf ? `${lineBuf}\n${line}` : line;
        }
      }
      if (lineBuf.trim()) chunks.push(lineBuf.trim());
      continue;
    }

    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length > maxLength) {
      pushCurrent();
      current = para;
    } else {
      current = candidate;
    }
  }
  pushCurrent();
  return chunks.length > 0 ? chunks : [text];
}

function buildPaginationFooter(pagination?: PaginationOptions): string | null {
  if (!pagination || pagination.showAll || pagination.totalCount <= pagination.pageSize) {
    return null;
  }
  const start = (pagination.page - 1) * pagination.pageSize + 1;
  const end = Math.min(pagination.totalCount, pagination.page * pagination.pageSize);
  const totalPages = Math.ceil(pagination.totalCount / pagination.pageSize);
  const parts = [
    `Mostrando *${start}–${end}* de *${pagination.totalCount}* resultados (pág. ${pagination.page}/${totalPages}).`,
  ];
  if (end < pagination.totalCount) {
    parts.push("Escribí *ver más* para seguir o *ver todos* para la lista completa.");
  }
  return `_${parts.join(" ")}_`;
}

function formatDate(iso: string | null | undefined): string {
  return formatBuenosAiresDate(iso);
}

function formatPeriodLabel(label: string): string {
  return label.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$3/$2/$1");
}

function statusToEmoji(status: string): string {
  switch (status) {
    case "DRAFT":
      return "📝 Borrador";
    case "CONFIRMED":
      return "⏳ Pendiente de preparación";
    case "IN_PREPARATION":
      return "📦 En preparación";
    case "DISPATCHED":
      return "🚚 Despachado";
    case "COMPLETED":
      return "✅ Recibido / Completado";
    case "CANCELLED":
      return "❌ Cancelado";
    default:
      return status;
  }
}

/**
 * Formats numeric stock quantities cleanly (avoids fractional digits when near-integer).
 */
export function formatStockQty(qty: number): string {
  if (Number.isInteger(qty) || Math.abs(qty - Math.round(qty)) < 0.001) {
    return Math.round(qty).toLocaleString("es-AR");
  }
  return Number(qty.toFixed(2)).toLocaleString("es-AR");
}

/**
 * Formats stock query results across locations with strict data freshness,
 * source provenance, and clear distinction between digital records and confirmed physical stock.
 */
export function formatStockResponse(
  data: { items: ProductStockItem[]; totalFound: number; queriedAt?: string },
  branchTarget: BranchTarget,
  searchQuery?: string,
  pagination?: PaginationOptions
): string {
  if (data.items.length === 0) {
    if (searchQuery) {
      return (
        "🔍 *Consulta de Stock*\n\n" +
        `No se encontró el producto *"${searchQuery}"* en el catálogo.\n` +
        "_Tip: Probá buscar por código numérico (ej. 'art 9043'), una sola palabra clave o por marca._"
      );
    }
    return (
      "🔍 *Consulta de Stock*\n\n" +
      "No se encontraron productos con ese criterio de búsqueda.\n" +
      "_Tip: Podés buscar por nombre (ej. 'alfajor havanna') o por código (ej. 'art 1052')._"
    );
  }

  const lines: string[] = ["📦 *Stock de Productos*\n"];

  for (const item of data.items) {
    lines.push(`*${item.description}* (Art. \`${item.articleId}\`)`);
    if (item.brand || item.rubro) {
      lines.push(`_Rubro:_ ${item.rubro ?? "General"} | _Marca:_ ${item.brand ?? "-"}`);
    }

    const stockParts: string[] = [];

    // 1. Centro (POS)
    if (branchTarget === "ALL" || branchTarget === "CENTRO") {
      let centroText = "";
      if (item.stockCentro !== null) {
        const qtyStr = `${formatStockQty(item.stockCentro)} u.`;
        if (item.isCentroCurrent === false && item.centroProvenance?.lastUpdatedAt) {
          const syncDate = formatBuenosAiresDateTime(item.centroProvenance.lastUpdatedAt);
          centroText = `${qtyStr} ⚠️ _(Dato del ${syncDate} - sincronización demorada)_`;
        } else if (item.stockCentro < 0) {
          centroText = `${qtyStr} ⚠️ _(Saldo negativo en sistema, verificar físico)_`;
        } else if (item.stockCentro === 0) {
          centroText = `0 u. _(Sin stock registrado)_`;
        } else {
          centroText = qtyStr;
        }
      } else if (item.centroProvenance?.freshnessLevel === "UNAVAILABLE") {
        centroText = "Fuente no disponible temporalmente";
      } else {
        centroText = "Sin registro en sistema";
      }
      stockParts.push(`• *Centro:* ${centroText}`);
    }

    // 2. Jardín (POS)
    if (branchTarget === "ALL" || branchTarget === "JARDIN") {
      let jardinText = "";
      if (item.stockJardin !== null) {
        const qtyStr = `${formatStockQty(item.stockJardin)} u.`;
        if (item.isJardinCurrent === false && item.jardinProvenance?.lastUpdatedAt) {
          const syncDate = formatBuenosAiresDateTime(item.jardinProvenance.lastUpdatedAt);
          jardinText = `${qtyStr} ⚠️ _(Dato del ${syncDate} - sincronización demorada)_`;
        } else if (item.stockJardin < 0) {
          jardinText = `${qtyStr} ⚠️ _(Saldo negativo en sistema, verificar físico)_`;
        } else if (item.stockJardin === 0) {
          jardinText = `0 u. _(Sin stock registrado)_`;
        } else {
          jardinText = qtyStr;
        }
      } else if (item.jardinProvenance?.freshnessLevel === "UNAVAILABLE") {
        jardinText = "Fuente no disponible temporalmente";
      } else {
        jardinText = "Sin registro en sistema";
      }
      stockParts.push(`• *Jardín:* ${jardinText}`);
    }

    // 3. Depósito Central (Warehouse - Live connection via stock_levels_raw)
    if (branchTarget === "ALL" || branchTarget === "DEPOSITO") {
      let depotText = "";
      const isDepotSyncDelayed = item.depotProvenance?.freshnessLevel === "OUTDATED";
      const depotSync = item.depotProvenance?.lastUpdatedAt
        ? `(sincronizado ${formatBuenosAiresDateTime(item.depotProvenance.lastUpdatedAt)}${isDepotSyncDelayed ? " - con demora" : ""})`
        : "";

      if (item.depotProvenance?.freshnessLevel === "UNAVAILABLE") {
        depotText = "Fuente no disponible en este momento";
      } else if (!item.depotRecorded || item.stockDepot === null) {
        depotText = "Sin registro en sistema";
      } else if (item.stockDepot <= 0) {
        depotText = `Sin stock ${depotSync}`.trim();
      } else {
        depotText = `${formatStockQty(item.stockDepot)} u. ${depotSync}`.trim();
      }
      stockParts.push(`• *Depósito:* ${depotText}`);
    }

    lines.push(stockParts.join("\n"));
    lines.push("");
  }

  lines.push("_Nota: Las cantidades reflejan los registros digitales del sistema al momento de la consulta. No confirman existencia física si ocurrieron ventas, traslados o mermas posteriores._");

  const pageFooter = buildPaginationFooter(pagination);
  if (pageFooter) {
    lines.push(`\n${pageFooter}`);
  } else if (data.totalFound > data.items.length) {
    lines.push(`\n_Mostrando los primeros ${data.items.length} de ${data.totalFound} productos encontrados._`);
  } else if (data.items.length > 1 && data.items.length <= 5) {
    lines.push(`\n_Tip: Podés consultar el código exacto de una presentación (ej. 'art ${data.items[0].articleId}')._`);
  }

  return lines.join("\n").trim();
}

/**
 * Formats stock alerts (negative stock, out of stock with sales).
 */
export function formatStockAlertsResponse(data: {
  branchName: string;
  negativeCount: number;
  outOfStockCount: number;
  negativeItems: Array<{ articleId: number; description: string; saldo: number }>;
  outOfStockItems: Array<{ articleId: number; description: string }>;
  provenance?: BranchProvenance;
  isCurrent?: boolean;
}): string {
  const lines: string[] = [`⚠️ *Alertas de Stock — Sucursal ${data.branchName}*\n`];

  if (data.isCurrent === false && data.provenance?.lastUpdatedAt) {
    const syncDate = formatBuenosAiresDateTime(data.provenance.lastUpdatedAt);
    lines.push(`⚠️ *Aviso de sincronización:* La fuente de ${data.branchName} fue actualizada por última vez el ${syncDate} (demorada).\n`);
  }

  lines.push(`• *En cero (con ventas recientes):* ${data.outOfStockCount} productos`);
  lines.push(`• *Con saldo negativo:* ${data.negativeCount} productos\n`);

  if (data.outOfStockItems.length > 0) {
    lines.push("*Principales faltantes en cero:*");
    for (const item of data.outOfStockItems) {
      lines.push(`• ${item.description} (Art. \`${item.articleId}\`)`);
    }
    lines.push("");
  }

  if (data.negativeItems.length > 0) {
    lines.push("*Artículos con saldo negativo:*");
    for (const item of data.negativeItems) {
      lines.push(`• ${item.description}: *${formatStockQty(item.saldo)} u.* (Art. \`${item.articleId}\`)`);
    }
    lines.push("");
  }

  lines.push("_Datos basados en registros digitales del sistema. No confirman existencia física en salón._");
  return lines.join("\n").trim();
}

/**
 * Formats weekly replenishment suggestions.
 */
export function formatReplenishmentResponse(data: {
  branchName: string;
  planningDate: string;
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  items: Array<{
    articleId: number;
    description: string;
    stockCurrent: number;
    stockDepot: number | null;
    suggestedQuantity: number;
    weeklyDemand: number | null;
    status?: string | null;
  }>;
  totalSuggested: number;
  depotProvenance?: BranchProvenance;
  isDepotCurrent?: boolean;
}, pagination?: PaginationOptions): string {
  const targetLabel =
    data.rubro && (data.supplierName || data.supplierCode)
      ? ` — ${formatRubroLabel(data.rubro)} (${data.supplierName || `Proveedor ${data.supplierCode}`})`
      : data.supplierName || data.supplierCode
      ? ` — ${data.supplierName || `Proveedor ${data.supplierCode}`}`
      : data.rubro
      ? ` — ${formatRubroLabel(data.rubro)}`
      : "";

  if (data.items.length === 0) {
    return (
      `📋 *Reposición Semanal${targetLabel} — Sucursal ${data.branchName}*\n\n` +
      `No hay productos pendientes de reposición según la demanda proyectada y el stock actual.`
    );
  }

  const lines: string[] = [
    `📋 *Sugerencias de Reposición${targetLabel} — Sucursal ${data.branchName}*`,
    `_Ciclo proyectado:_ ${formatDate(data.planningDate)}`,
    `_Total a reponer sugerido:_ ${data.totalSuggested} productos\n`,
  ];

  if (data.isDepotCurrent === false) {
    lines.push("⚠️ *Aviso Depósito:* El stock de Depósito no cuenta con conexión en tiempo real confirmada. Se recomienda verificar existencias físicas antes de confirmar despachos.\n");
  }

  // QA-030: los artículos con stock negativo no reciben sugerencia automática — el motor
  // los marca NEGATIVE_STOCK con cantidad NULL. Mostrarlos como "Pedir: 0 u." era incorrecto
  // y peligroso (parecía que no había que hacer nada). Van en sección separada de revisión
  // manual, conservando el valor negativo real del stock.
  const negativeItems = data.items.filter(
    (item) => item.status === "NEGATIVE_STOCK" || item.stockCurrent < 0
  );
  const regularItems = data.items.filter(
    (item) => !(item.status === "NEGATIVE_STOCK" || item.stockCurrent < 0)
  );

  if (regularItems.length > 0) {
    lines.push("*Principales sugerencias recomendadas:*");
  }

  for (const item of regularItems) {
    let depotInfo = "";
    if (item.stockDepot !== null) {
      if (data.isDepotCurrent === false) {
        depotInfo = ` | Depo: s/conf. (${formatStockQty(item.stockDepot)} u.)`;
      } else {
        depotInfo = ` | Depo: ${formatStockQty(item.stockDepot)} u.`;
      }
    }
    lines.push(
      `• *${item.description}* (Art. \`${item.articleId}\`)\n` +
      `  *Pedir: ${formatStockQty(item.suggestedQuantity)} u.* (Stock actual: ${formatStockQty(item.stockCurrent)} u.${depotInfo})`
    );
  }

  if (negativeItems.length > 0) {
    lines.push("\n⚠️ *Revisión manual — stock negativo (sin sugerencia automática):*");
    for (const item of negativeItems) {
      lines.push(
        `• *${item.description}* (Art. \`${item.articleId}\`): stock *${formatStockQty(item.stockCurrent)} u.* — verificar el saldo en el sistema antes de pedir.`
      );
    }
  }

  lines.push("");
  const pageFooter = buildPaginationFooter(pagination);
  if (pageFooter) {
    lines.push(pageFooter);
    lines.push(`💡 _También podés pedir: «Excel de reposición para ${data.branchName}»._\n`);
  } else if (data.totalSuggested > data.items.length) {
    lines.push(`_Mostrando las primeras ${data.items.length} de ${data.totalSuggested} sugerencias._`);
    lines.push(`💡 _Para ver la lista completa con fórmulas de reposición, podés pedir: «Excel de reposición para ${data.branchName}»._\n`);
  }
  lines.push("_Cálculo basado en demanda de las últimas 6 semanas y estacionalidad YoY._");
  return lines.join("\n").trim();
}

/**
 * Formats detailed order info (by visible order number).
 */
export function formatOrderDetailResponse(order: any): string {
  const visibleNumber = order.order_number ?? order.id;
  const originName = order.origin_branch_id === 2 ? "Centro" : order.origin_branch_id === 3 ? "Jardín" : "Sucursal";
  const destName = order.destination_branch_id === 1 ? "Depósito Central" : "Depósito";

  const lines: string[] = [
    `📋 *Detalle del Pedido #${visibleNumber}*`,
    `• *Origen:* ${originName}`,
    `• *Destino:* ${destName}`,
    `• *Estado:* ${statusToEmoji(order.status)}`,
    `• *Fecha de creación:* ${formatDate(order.created_at)}`,
  ];

  if (order.planning_date) {
    lines.push(`• *Fecha planificada:* ${formatDate(order.planning_date)}`);
  }
  if (order.confirmed_at) {
    lines.push(`• *Fecha confirmación:* ${formatDate(order.confirmed_at)}`);
  }
  if (order.completed_at) {
    lines.push(`• *Fecha recepción:* ${formatDate(order.completed_at)}`);
  }

  lines.push("");
  lines.push("*Cantidades acumuladas:*");
  lines.push(`• Ítems distintos: ${order.item_count}`);
  lines.push(`• Unidades pedidas: ${order.requested_units}`);
  if (order.approved_units > 0) lines.push(`• Unidades aprobadas: ${order.approved_units}`);
  if (order.prepared_units > 0) lines.push(`• Unidades preparadas: ${order.prepared_units}`);
  if (order.dispatched_units > 0) lines.push(`• Unidades despachadas: ${order.dispatched_units}`);
  if (order.received_units > 0) lines.push(`• Unidades recibidas: ${order.received_units}`);

  if (order.items && order.items.length > 0) {
    lines.push("\n*Principales artículos:*");
    const previewItems = order.items.slice(0, 6);
    for (const item of previewItems) {
      lines.push(
        `• ${item.product_name_snapshot} (Art. \`${item.article_id}\`): ` +
        `Ped: *${item.requested_quantity}* | Desp: *${item.dispatched_quantity ?? item.prepared_quantity ?? "-"}*`
      );
    }
    if (order.items.length > 6) {
      lines.push(`_... y ${order.items.length - 6} artículos más._`);
    }
  }

  return lines.join("\n").trim();
}

/**
 * Formats recent orders list.
 */
export function formatRecentOrdersResponse(data: { total: number; rows: Order[] }): string {
  if (data.rows.length === 0) {
    return "📋 *Pedidos*\n\nNo se encontraron pedidos registrados.";
  }

  const lines: string[] = [`📋 *Últimos Pedidos Registrados* (${data.total} en total)\n`];

  for (const o of data.rows) {
    const num = o.order_number ?? o.id;
    const branchName = o.origin_branch_id === 2 ? "Centro" : o.origin_branch_id === 3 ? "Jardín" : "Sucursal";
    lines.push(
      `*Pedido #${num}* — ${branchName}\n` +
      `• Estado: ${statusToEmoji(o.status)}\n` +
      `• Unidades: ${o.requested_units} pedidas | ${o.dispatched_units} despachadas\n` +
      `• Fecha: ${formatDate(o.created_at)}\n`
    );
  }

  lines.push("_Para ver el detalle completo, escribí *Pedido #3*_");
  return lines.join("\n").trim();
}

/**
 * Formats pending orders for warehouse and stores.
 */
export function formatPendingOrdersResponse(data: {
  summary: { pending: number; inPreparation: number; readyToDispatch: number; dispatched: number; completed: number };
  orders: Order[];
}): string {
  const lines: string[] = [
    "📦 *Estado de Pedidos Pendientes*\n",
    `• *Por preparar (Confirmados):* ${data.summary.pending}`,
    `• *En preparación:* ${data.summary.inPreparation}`,
    `• *Listos para despachar:* ${data.summary.readyToDispatch}`,
    `• *Despachados (en viaje / por recibir):* ${data.summary.dispatched}\n`,
  ];

  if (data.orders.length > 0) {
    lines.push("*Pedidos activos en curso:*");
    for (const o of data.orders) {
      const num = o.order_number ?? o.id;
      const origin = o.origin_branch_id === 2 ? "Centro" : o.origin_branch_id === 3 ? "Jardín" : "Sucursal";
      lines.push(
        `• *Pedido #${num}* (${origin}): ${statusToEmoji(o.status)} — ${o.requested_units} unidades`
      );
    }
    lines.push("");
  } else {
    lines.push("✅ No hay pedidos pendientes de despacho o recepción en este momento.\n");
  }

  lines.push("_Escribí *Pedido #X* para ver el contenido de cualquiera de ellos._");
  return lines.join("\n").trim();
}

/**
 * Formats supplier inquiry response.
 */
export function formatProductSupplierResponse(
  rows: Array<{
    article_id: number;
    description: string;
    supplier_code: string | null;
    supplier_name: string | null;
    brand: string | null;
    rubro: string | null;
  }>
): string {
  if (rows.length === 0) {
    return "🔍 No se encontró el producto o no tiene proveedor asignado en el catálogo.";
  }

  const lines: string[] = ["🏢 *Información de Proveedor*\n"];
  for (const r of rows) {
    const prov = r.supplier_name ? `${r.supplier_name} (${r.supplier_code})` : r.supplier_code ?? "Sin asignar";
    lines.push(
      `*${r.description}* (Art. \`${r.article_id}\`)\n` +
      `• *Proveedor:* ${prov}\n` +
      `• *Rubro:* ${r.rubro ?? "-"}\n` +
      `• *Marca:* ${r.brand ?? "-"}\n`
    );
  }

  return lines.join("\n").trim();
}

/**
 * Formats products of a supplier.
 */
export function formatSupplierProductsResponse(
  rows: Array<{
    article_id: number;
    description: string;
    supplier_code: string | null;
    supplier_name: string | null;
    brand: string | null;
  }>,
  supplierSearch: string,
  pagination?: PaginationOptions
): string {
  if (rows.length === 0) {
    return `🔍 No se encontraron productos asociados al proveedor *"${supplierSearch}"*.`;
  }

  const prov = rows[0]?.supplier_name || rows[0]?.supplier_code || supplierSearch;
  const totalCount = pagination?.totalCount ?? rows.length;
  const lines: string[] = [`🏢 *Productos del Proveedor ${prov}* (${totalCount} artículos)\n`];

  for (const r of rows) {
    lines.push(`• *${r.description}* (Art. \`${r.article_id}\`)${r.brand ? ` — _${r.brand}_` : ""}`);
  }

  const pageFooter = buildPaginationFooter(pagination);
  if (pageFooter) {
    lines.push(`\n${pageFooter}`);
  } else {
    lines.push(`\n_Mostrando ${rows.length} productos registrados._`);
  }
  return lines.join("\n").trim();
}

/**
 * Formats period overview (units, movements, variation).
 */
export function formatOverviewResponse(overview: {
  branchName: string;
  periodLabel: string;
  freshnessWarning?: string | null;
  net_units: number;
  movements: number;
  variation_vs_previous_percent: number | null;
  previous_net_units: number;
  stock_total: number;
  products_without_stock: number;
  active_products: number;
  last_updated_at: string | null;
}): string {
  const variationStr =
    overview.variation_vs_previous_percent !== null
      ? `${overview.variation_vs_previous_percent >= 0 ? "+" : ""}${overview.variation_vs_previous_percent.toFixed(1)}%`
      : "Sin datos previos";

  const lines: string[] = [
    ...(overview.freshnessWarning ? [overview.freshnessWarning, ""] : []),
    `📊 *Resumen Operativo — Sucursal ${overview.branchName}*`,
    `_Período:_ ${formatPeriodLabel(overview.periodLabel)}\n`,
    `• *Unidades netas vendidas:* ${overview.net_units.toLocaleString("es-AR")} u.`,
    `• *Movimientos de stock:* ${overview.movements.toLocaleString("es-AR")}`,
    `• *Variación vs. período anterior:* ${variationStr} (${overview.previous_net_units.toLocaleString("es-AR")} u.)`,
    `• *Stock total actual:* ${overview.stock_total.toLocaleString("es-AR")} u.`,
    `• *Productos en catálogo activo:* ${overview.active_products}`,
    `• *Productos sin stock:* ${overview.products_without_stock}`,
  ];

  if (overview.last_updated_at) {
    lines.push(`\n_Última sincronización:_ ${formatDate(overview.last_updated_at)}`);
  }

  lines.push("\n_Nota: ventas al público menos devoluciones (sin transferencias entre sucursales)._");
  return lines.join("\n").trim();
}

/**
 * Formats top selling products.
 */
export function formatTopProductsResponse(data: {
  branchName: string;
  products: Array<{
    article_id: number;
    description: string | null;
    brand: string | null;
    net_units: number;
    movements: number;
  }>;
}): string {
  if (data.products.length === 0) {
    return `📊 *Más Vendidos — Sucursal ${data.branchName}*\n\nNo se registraron ventas en el período consultado.`;
  }

  const lines: string[] = [
    `🏆 *Top Artículos Más Vendidos — Sucursal ${data.branchName}*\n`,
  ];

  data.products.forEach((p, idx) => {
    const desc = p.description ?? `Artículo ${p.article_id}`;
    lines.push(
      `${idx + 1}. *${desc}* (Art. \`${p.article_id}\`)\n` +
      `   • *${p.net_units} unidades netas* (${p.movements} operaciones)`
    );
  });

  return lines.join("\n").trim();
}

/**
 * Formats system health / data sync status.
 */
export function formatSystemHealthResponse(health: {
  first_movement: string | null;
  last_movement: string | null;
  total_movements: number;
  freshness: { status: string; age_minutes: number | null };
}): string {
  const statusEmoji =
    health.freshness.status === "OK" ? "🟢 Normal" :
    health.freshness.status === "WARNING" ? "🟡 Advertencia" :
    health.freshness.status === "ERROR" ? "🔴 Retrasado" : "⚪ Sin configurar";

  const lines: string[] = [
    "📡 *Estado y Salud de Sincronización*\n",
    `• *Estado del pipeline:* ${statusEmoji}`,
    `• *Demora estimada:* ${health.freshness.age_minutes !== null ? `${health.freshness.age_minutes} min` : "Desconocida"}`,
    `• *Último movimiento registrado:* ${health.last_movement ?? "Sin registros"}`,
    `• *Total histórico de movimientos:* ${health.total_movements.toLocaleString("es-AR")}`,
  ];

  return lines.join("\n").trim();
}

/**
 * Formats help menu.
 */
/**
 * Formats low stock query response with data freshness warnings.
 */
export function formatLowStockResponse(data: {
  branchName: string;
  branchId: number;
  total: number;
  rubro?: string;
  items: Array<{
    articleId: number;
    description: string;
    saldo: number;
    stockStatus: "OUT_OF_STOCK" | "AVAILABLE";
  }>;
  provenance?: BranchProvenance;
  isCurrent?: boolean;
}, pagination?: PaginationOptions): string {
  const rubroHeader = data.rubro ? ` (${formatRubroLabel(data.rubro)})` : "";
  if (data.items.length === 0) {
    const rubroSuffix = data.rubro ? ` para el rubro *${formatRubroLabel(data.rubro)}*` : "";
    return (
      `📉 *Productos con menor stock — ${data.branchName}${rubroHeader}*\n\n` +
      `No se registraron productos con stock bajo o sin existencias${rubroSuffix} para esta sucursal.`
    );
  }

  const lines: string[] = [
    `📉 *Productos con menor stock — ${data.branchName}${rubroHeader}*\n`,
  ];

  if (data.isCurrent === false && data.provenance?.lastUpdatedAt) {
    const dateStr = formatBuenosAiresDate(data.provenance.lastUpdatedAt);
    lines.push(`⚠️ *Aviso de actualidad:* Los registros de ${data.branchName} provienen de una sincronización del ${dateStr} y pueden no reflejar el inventario actual.\n`);
  }

  for (const item of data.items) {
    let saldoText = `${formatStockQty(item.saldo)} u.`;
    if (item.saldo < 0) {
      saldoText = `${formatStockQty(item.saldo)} u. ⚠️ (Saldo negativo, revisar)`;
    } else if (item.saldo === 0) {
      saldoText = `0 u. ⚠️ (Sin stock)`;
    }
    lines.push(`• *${item.description}* (Art. \`${item.articleId}\`): *${saldoText}*`);
  }

  const lowStockFooter = buildPaginationFooter(pagination);
  if (lowStockFooter) {
    lines.push(`\n${lowStockFooter}`);
  } else if (data.total > data.items.length) {
    lines.push(`\n_Mostrando los primeros ${data.items.length} de ${data.total} productos registrados con menor stock._`);
  }

  lines.push("\n_Nota: Registros digitales sujetos a validación física en salón/depósito._");
  return lines.join("\n").trim();
}

/**
 * Formats deposit availability response (items in Depósito Central missing in a retail branch).
 * If the Depósito snapshot is outdated or absent, refuses to present unconfirmed stock.
 */
export function formatDepositAvailabilityResponse(data: {
  branchName: string;
  branchId: number;
  rubro?: string;
  total: number;
  items: Array<{
    articleId: number;
    description: string;
    branchStock: number;
    depotStock: number;
    rubro?: string;
  }>;
  depotProvenance?: BranchProvenance;
  isDepotCurrent?: boolean;
}, pagination?: PaginationOptions): string {
  const rubroHeader = data.rubro ? ` (${formatRubroLabel(data.rubro)})` : "";

  // If depot is outdated or unverified:
  if (data.isDepotCurrent === false) {
    const dateStr = data.depotProvenance?.lastUpdatedAt
      ? formatBuenosAiresDateTime(data.depotProvenance.lastUpdatedAt)
      : "anterior";
    return (
      `🏪 *Disponibilidad en Depósito Central para ${data.branchName}${rubroHeader}*\n\n` +
      `⚠️ *No es posible confirmar la disponibilidad actual en Depósito en este momento.*\n` +
      `La conexión con la fuente de Depósito Central no se encuentra actualizada o disponible (última actualización: ${dateStr}). ` +
      `Por seguridad operativa, no se confirman traslados sin un inventario de depósito vigente.`
    );
  }

  if (data.items.length === 0) {
    const rubroSuffix = data.rubro ? ` de *${formatRubroLabel(data.rubro)}*` : "";
    return (
      `🏪 *Disponibilidad en Depósito Central para ${data.branchName}${rubroHeader}*\n\n` +
      `No se encontraron productos${rubroSuffix} sin stock en ${data.branchName} que cuenten con stock disponible en el Depósito Central.`
    );
  }

  const lines: string[] = [
    `🏪 *Disponibilidad en Depósito Central para ${data.branchName}${rubroHeader}*`,
    `_Productos con stock en Depósito que faltan o tienen saldo en cero en ${data.branchName}:_\n`,
  ];

  for (const item of data.items) {
    const branchStockText = item.branchStock <= 0 ? "0 u." : `${formatStockQty(item.branchStock)} u.`;
    lines.push(
      `• *${item.description}* (Art. \`${item.articleId}\`)\n` +
      `  Depósito: *${formatStockQty(item.depotStock)} u.* | ${data.branchName}: ${branchStockText}`
    );
  }

  const depotFooter = buildPaginationFooter(pagination);
  if (depotFooter) {
    lines.push(`\n${depotFooter}`);
  } else if (data.total > data.items.length) {
    lines.push(`\n_Mostrando los primeros ${data.items.length} de ${data.total} productos disponibles en depósito._`);
  }

  lines.push(`\n💡 _Para solicitar el traslado podés pedir: «Preparame un Excel de reposición para ${data.branchName}»._`);
  lines.push("_Nota: Cantidades obtenidas del sistema en tiempo real. Sujetas a confirmación física al momento de preparar._");
  return lines.join("\n").trim();
}

/**
 * Formats next delivery query response.
 */
export function formatNextDeliveryMessage(): string {
  return (
    "🚚 *Próximos Pedidos*\n\n" +
    "Todavía no tengo una fecha de llegada confirmada disponible en el sistema. Podés consultar los pedidos registrados o la reposición semanal."
  );
}

/**
 * Formats ambiguous pending query response.
 */
export function formatAmbiguousPendingMessage(): string {
  return (
    "❓ *Consulta de Pendientes*\n\n" +
    "¿Querés consultar pedidos pendientes o productos que necesitan reposición?"
  );
}

/**
 * Formats purchase query response.
 */
export function formatPurchaseQueryMessage(): string {
  return (
    "🛒 *Sugerencia de Compras*\n\n" +
    "El sistema no genera órdenes de compra automáticas arbitrarias. Las necesidades de compra se determinan en base al cálculo de reposición semanal.\n\n" +
    "Podés consultar: _«Reposición Centro»_ o _«Reposición Jardín»_ para ver las cantidades sugeridas a reponer."
  );
}

/**
 * Formats greeting message matching Section 4 specification.
 */
export function formatGreetingMessage(name?: string): string {
  const greeted = name ? name : "Mónica";
  return (
    `👋 ¡Hola, ${greeted}! Soy el asistente de La Casa del Kioskero.\n\n` +
    "Puedo ayudarte a consultar la información del negocio:\n\n" +
    "📦 *1. Stock de productos*\n" +
    "Buscá un artículo por nombre o código y consultá las cantidades disponibles en Centro, Jardín y Depósito Central.\n\n" +
    "🧾 *2. Pedidos registrados*\n" +
    "Consultá los últimos pedidos, sus fechas, estados y cantidades.\n\n" +
    "🚚 *3. Reposición semanal*\n" +
    "Consultá qué productos se recomienda reponer en cada sucursal, según la información disponible.\n\n" +
    "📊 *4. Resúmenes del negocio*\n" +
    "Consultá indicadores y movimientos disponibles en el sistema.\n\n" +
    "📑 *5. Excel de reposición por rubro y sucursal*\n" +
    "Generá la planilla lista para armar el pedido indicando el rubro y la sucursal (por ejemplo: _«Excel de cigarrillos para Centro»_ o _«Quiero la planilla de bebidas para Jardín»_).\n" +
    "También podés solicitar reposición por proveedor (por ejemplo: _«Excel de Coca-Cola»_ o _«Excel del proveedor 50350»_).\n\n" +
    "📋 *6. Inventario completo por rubro (Excel)*\n" +
    "Descargá la planilla con todo el catálogo y stock de un rubro en Centro, Jardín y Depósito (por ejemplo: _«Inventario de Cigarrillos»_ o _«Excel rubro Bebidas»_).\n\n" +
    "🏭 *7. Inventario completo por proveedor (Excel)*\n" +
    "Descargá la planilla con todos los productos de un proveedor y sus cantidades en cada sucursal (por ejemplo: _«Inventario de Arcor»_, _«Excel proveedor 50350»_ o _«Planilla Coca Cola»_).\n\n" +
    "Podés escribirme una pregunta directamente o pedirme `ayuda` para ver estas opciones.\n\n" +
    "_Si una función todavía no está disponible, te lo voy a indicar._"
  );
}

/**
 * Formats help menu.
 */
export function formatHelpMessage(name?: string): string {
  return formatGreetingMessage(name);
}

/**
 * Formats unauthorized refusal message.
 */
export function formatUnauthorizedMessage(): string {
  return (
    "🔒 *Acceso Restringido*\n\n" +
    "Este canal de WhatsApp es de uso exclusivo y privado para la administración de *La Casa del Kioskero*.\n\n" +
    "Tu número de teléfono no se encuentra en la lista de accesos autorizados."
  );
}

/**
 * Formats clarification message.
 */
export function formatClarificationMessage(msg: string): string {
  return `ℹ️ *Aclaración requerida*\n\n${msg}`;
}

/**
 * Formats fallback message for unknown or unsupported intents.
 */
export function formatUnknownMessage(): string {
  return (
    "👋 No terminé de entender tu consulta. Te muestro algunas cosas que podés pedirme:\n\n" +
    "📦 *Consultar stock*\n" +
    "• \"¿Cuánto stock hay del artículo 9043 en Centro?\"\n" +
    "• \"Buscá el artículo 9043\"\n" +
    "• \"¿Cuánto tenemos de alfajor Bon o Bon?\"\n\n" +
    "📊 *Consultar faltantes y reposición*\n" +
    "• \"¿Qué productos tengo que reponer en Centro?\"\n" +
    "• \"¿Qué cigarrillos tengo que pedir para Jardín?\"\n" +
    "• \"¿Qué productos están bajos de stock en Centro?\"\n" +
    "• \"¿Qué productos faltan en Centro pero hay en el depósito?\"\n\n" +
    "📄 *Generar Excel de reposición*\n" +
    "• \"Preparame un Excel de reposición para Centro\"\n" +
    "• \"Haceme un Excel de galletitas para Jardín\"\n" +
    "• \"Pasame la reposición del proveedor Arcor para Centro\"\n" +
    "• \"Generá el Excel de cigarrillos para Jardín\"\n\n" +
    "📋 *Descargar inventario completo (Excel)*\n" +
    "• \"Inventario de cigarrillos en Excel\"\n" +
    "• \"Excel completo del proveedor 50350\"\n" +
    "• \"Planilla de stock de bebidas\"\n" +
    "• \"Inventario de Arcor en Excel\"\n\n" +
    "🏪 *Consultar por sucursal*\n" +
    "Podés consultar por *Centro* o *Jardín*. El Depósito Central abastece a ambas sucursales.\n\n" +
    "💡 _También podés escribir el nombre de un producto o su código para buscarlo._\n\n" +
    "¿Qué necesitás consultar?"
  );
}

/**
 * Formats caption for replenishment Excel document sent via WhatsApp.
 */
export function formatReplenishmentExcelCaption(params: {
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  branchName: string;
  totalEligible: number;
  planningDate: string;
  negativeStockCount: number;
  negativeStockProducts?: Array<{
    articleId: number;
    description: string | null;
    currentStock: number;
  }>;
}): string {
  const { rubro, supplierCode, supplierName, branchName, totalEligible, planningDate, negativeStockCount, negativeStockProducts } = params;
  const rubroLabel = rubro ? formatRubroLabel(rubro) : "";
  const supplierDisp = supplierName
    ? supplierName.toLowerCase().startsWith("proveedor")
      ? supplierName
      : `Proveedor ${supplierName}`
    : supplierCode
    ? `Proveedor ${supplierCode}`
    : "";

  const header =
    rubro && supplierDisp
      ? `Planilla de Reposición — ${rubroLabel} (${supplierDisp})`
      : supplierDisp
      ? `Planilla de Reposición — ${supplierDisp}`
      : `Planilla de Reposición — ${rubroLabel || "General"}`;

  const lines: string[] = [
    `📊 *${header}*`,
    `📍 *Sucursal:* ${branchName}`,
    `📅 *Planificación:* ${planningDate}`,
    `📦 *Productos a pedir:* ${totalEligible}`,
  ];

  if (negativeStockCount > 0) {
    lines.push(
      `\n⚠️ *Atención:* Se detectaron *${negativeStockCount} producto${negativeStockCount === 1 ? "" : "s"} con stock negativo* en el local. No fueron incluidos con cantidad automática y requieren revisión manual.`
    );
    if (negativeStockProducts && negativeStockProducts.length > 0) {
      const preview = negativeStockProducts.slice(0, 3);
      for (const p of preview) {
        lines.push(`• Art. \`${p.articleId}\` — ${p.description ?? "Sin descripción"} (Stock: *${p.currentStock}*)`);
      }
      if (negativeStockProducts.length > 3) {
        lines.push(`_... y ${negativeStockProducts.length - 3} producto(s) más con saldo negativo._`);
      }
    }
  }

  return lines.join("\n").trim();
}

/**
 * Formats message when a replenishment Excel query returns 0 eligible products.
 */
export function formatReplenishmentExcelEmptyMessage(params: {
  rubro?: string;
  supplierCode?: string;
  supplierName?: string;
  branchName: string;
  negativeStockCount: number;
  negativeStockProducts?: Array<{
    articleId: number;
    description: string | null;
    currentStock: number;
  }>;
}): string {
  const { rubro, supplierCode, supplierName, branchName, negativeStockCount, negativeStockProducts } = params;
  const rubroLabel = rubro ? formatRubroLabel(rubro) : "";
  const targetLabel =
    rubro && (supplierName || supplierCode)
      ? `${rubroLabel} (${supplierName || `Proveedor ${supplierCode}`})`
      : supplierName || supplierCode
      ? supplierName || `Proveedor ${supplierCode}`
      : rubroLabel || "este criterio";

  const scopePhrase = rubro ? "en este rubro" : "para este proveedor";
  let text = `ℹ️ *Reposición — ${targetLabel} (${branchName})*\n\nNo hay productos con necesidad de reposición ${scopePhrase} (todos los artículos cuentan con stock suficiente para cubrir la demanda proyectada).`;

  if (negativeStockCount > 0) {
    text += `\n\n⚠️ *Atención:* Hay *${negativeStockCount} producto${negativeStockCount === 1 ? "" : "s"} con stock negativo* que requieren revisión manual en la sucursal:`;
    if (negativeStockProducts && negativeStockProducts.length > 0) {
      const preview = negativeStockProducts.slice(0, 3);
      for (const p of preview) {
        text += `\n• Art. \`${p.articleId}\` — ${p.description ?? "Sin descripción"} (Stock: *${p.currentStock}*)`;
      }
      if (negativeStockProducts.length > 3) {
        text += `\n_... y ${negativeStockProducts.length - 3} producto(s) más con saldo negativo._`;
      }
    }
  }

  return text;
}

export function formatInventoryResponse(
  data: CompleteInventoryResult,
  itemsSlice: InventoryReportItem[],
  pagination?: PaginationOptions
): string {
  const scopeParts: string[] = [];
  if (data.rubro) scopeParts.push(formatRubroLabel(data.rubro));
  if (data.supplierName || data.supplierCode) {
    scopeParts.push(data.supplierName || `Proveedor ${data.supplierCode}`);
  }
  const scopeLabel = scopeParts.length > 0 ? ` — ${scopeParts.join(" · ")}` : "";

  if (itemsSlice.length === 0) {
    return (
      `📦 *Inventario Completo${scopeLabel} (${data.branchName})*\n\n` +
      `No se encontraron artículos para ese criterio en el catálogo.`
    );
  }

  const lines: string[] = [
    `📦 *Inventario Completo${scopeLabel} — ${data.branchName}*`,
    `_Total encontrado:_ *${data.total}* artículos · _Consultado:_ ${formatBuenosAiresDateTime(data.queriedAt)}\n`,
  ];

  for (const item of itemsSlice) {
    lines.push(
      `*${item.description}* (Art. \`${item.articleId}\`)` +
        `${item.rubro ? ` · _${item.rubro}_` : ""}` +
        `${item.supplierCode ? ` · Prov. ${item.supplierCode}` : ""}`
    );

    const stockLineParts: string[] = [];
    if (data.branchTarget === "ALL" || data.branchTarget === "CENTRO") {
      const centroVal = item.stockCentro === null ? "s/reg." : `${formatStockQty(item.stockCentro)} u.`;
      const baseNote = item.baseStockCentro !== null ? ` (Base: ${formatStockQty(item.baseStockCentro)})` : "";
      stockLineParts.push(`Centro: *${centroVal}*${baseNote}`);
    }
    if (data.branchTarget === "ALL" || data.branchTarget === "JARDIN") {
      const jardinVal = item.stockJardin === null ? "s/reg." : `${formatStockQty(item.stockJardin)} u.`;
      const baseNote = item.baseStockJardin !== null ? ` (Base: ${formatStockQty(item.baseStockJardin)})` : "";
      stockLineParts.push(`Jardín: *${jardinVal}*${baseNote}`);
    }
    if (data.branchTarget === "ALL" || data.branchTarget === "DEPOSITO") {
      const depotVal = item.stockDepot === null ? "s/reg." : `${formatStockQty(item.stockDepot)} u.`;
      stockLineParts.push(`Depósito: *${depotVal}*`);
    }

    lines.push(`  ${stockLineParts.join(" | ")}`);
  }

  lines.push("");
  const pageFooter = buildPaginationFooter(pagination);
  if (pageFooter) {
    lines.push(pageFooter);
  }
  lines.push("💡 _Si querés descargar todo en planilla, pedime: «Excel de inventario ...»._");
  return lines.join("\n").trim();
}

export function formatInventoryExcelCaption(data: CompleteInventoryResult): string {
  const scopeParts: string[] = [];
  if (data.rubro) scopeParts.push(formatRubroLabel(data.rubro));
  if (data.supplierName || data.supplierCode) {
    scopeParts.push(data.supplierName || `Proveedor ${data.supplierCode}`);
  }
  const scopeLabel = scopeParts.length > 0 ? scopeParts.join(" · ") : "Catálogo completo";

  return [
    `📦 *Planilla de Inventario — ${scopeLabel}*`,
    `📍 *Sucursal(es):* ${data.branchName}`,
    `📋 *Artículos incluidos:* ${data.total}`,
    `🕒 *Consultado:* ${formatBuenosAiresDateTime(data.queriedAt)}`,
    `_Incluye stock actual por sucursal, stock base configurado y estado del catálogo._`,
  ].join("\n");
}

export function formatInventoryExcelEmptyMessage(data: CompleteInventoryResult): string {
  const scopeParts: string[] = [];
  if (data.rubro) scopeParts.push(formatRubroLabel(data.rubro));
  if (data.supplierName || data.supplierCode) {
    scopeParts.push(data.supplierName || `Proveedor ${data.supplierCode}`);
  }
  const scopeLabel = scopeParts.length > 0 ? ` de *${scopeParts.join(" · ")}*` : "";
  return `ℹ️ *Inventario — ${data.branchName}*\n\nNo se encontraron artículos${scopeLabel} en el catálogo vigente.`;
}
