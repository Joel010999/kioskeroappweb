"use client";
/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

import { useEffect, useRef, useState } from "react";
import { activityActorLabel } from "./activity";
import {
  branchDisplayName,
  OperationsNavigation,
} from "@/features/navigation/operations-navigation";
import { downloadOrderExcel } from "@/features/excel/order-export";
import { ExcelImportModal } from "./excel-import-modal";
import { BrandLogo } from "@/features/navigation/brand-logo";

type Status =
  | "DRAFT"
  | "CONFIRMED"
  | "RECEIVED_BY_WAREHOUSE"
  | "IN_PREPARATION"
  | "PARTIALLY_PREPARED"
  | "PREPARED"
  | "DISPATCHED"
  | "PARTIALLY_RECEIVED"
  | "COMPLETED"
  | "CANCELLED";
type Item = {
  id: number;
  article_id: number;
  product_name_snapshot: string;
  classification_code_snapshot?: string | null;
  requested_quantity: number;
  approved_quantity: number | null;
  prepared_quantity: number | null;
  dispatched_quantity: number | null;
  received_quantity: number | null;
  unit_measure_snapshot?: string | null;
  rubro?: string | null;
  package_units?: number | null;
  presentation?: string | null;
  presentation_display?: string | null;
  stock_depot?: number | null;
  supplier_code?: string | null;
};
type Event = {
  id: number;
  event_type: string;
  created_at: string;
  user_id: string | null;
  actor_name?: string | null;
};
type Order = {
  id: number;
  order_number?: number;
  status: Status;
  created_at: string;
  item_count: number;
  requested_units: number;
  approved_units: number;
  prepared_units: number;
  dispatched_units: number;
  received_units: number;
  origin_branch_id?: number | null;
  planning_date?: string | null;
  items?: Item[];
  events?: Event[];
};
type Summary = {
  pending: number;
  inPreparation: number;
  readyToDispatch: number;
  dispatched: number;
  completed: number;
};

const fmt = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const labels: Record<Status, string> = {
  DRAFT: "Borrador",
  CONFIRMED: "Confirmado",
  RECEIVED_BY_WAREHOUSE: "Recibido en depósito",
  IN_PREPARATION: "En preparacion",
  PARTIALLY_PREPARED: "Preparación parcial",
  PREPARED: "Preparado",
  DISPATCHED: "Despachado",
  PARTIALLY_RECEIVED: "Recepción parcial",
  COMPLETED: "Completado",
  CANCELLED: "Cancelado",
};
const events: Record<string, string> = {
  ORDER_CREATED: "Pedido creado",
  ITEM_ADDED: "Producto agregado",
  ITEM_REMOVED: "Producto quitado",
  ITEM_QUANTITY_CHANGED: "Cantidad solicitada actualizada",
  ORDER_CONFIRMED: "Solicitud confirmada",
  ORDER_CANCELLED: "Pedido cancelado",
  ORDER_IN_PREPARATION: "Preparacion iniciada",
  ORDER_DISPATCHED: "Despacho registrado",
  ORDER_COMPLETED: "Recepcion completada",
  ORDER_RECEIVED_BY_WAREHOUSE: "Recepción en depósito registrada",
  PREPARATION_STARTED: "Preparación iniciada",
  ITEM_APPROVED_QUANTITY_CHANGED: "Cantidad aprobada actualizada",
  ITEM_PREPARED_QUANTITY_CHANGED: "Cantidad preparada actualizada",
  ORDER_PARTIALLY_PREPARED: "Preparación parcial registrada",
  ORDER_PREPARED: "Preparación completada",
  ITEM_DISPATCHED_QUANTITY_CHANGED: "Cantidad despachada registrada",
  ITEM_RECEIVED_QUANTITY_CHANGED: "Cantidad recibida registrada",
  ORDER_PARTIALLY_RECEIVED: "Recepción parcial registrada",
};
const filters: Array<{
  value: string;
  label: string;
  status?: Status;
  ready?: boolean;
}> = [
  { value: "", label: "Todos" },
  { value: "pending", label: "Pendientes de preparacion", status: "CONFIRMED" },
  { value: "preparing", label: "En preparacion", status: "IN_PREPARATION" },
  { value: "ready", label: "Listos para despacho", ready: true },
  { value: "dispatched", label: "Despachados", status: "DISPATCHED" },
  { value: "completed", label: "Completados", status: "COMPLETED" },
  { value: "cancelled", label: "Cancelados", status: "CANCELLED" },
];

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, init);
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error || "No pudimos completar la accion.");
  return result;
}
function nextSaturdayStr(): string {
  const now = new Date();
  const date = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  date.setUTCDate(date.getUTCDate() + ((6 - date.getUTCDay() + 7) % 7));
  return date.toISOString().slice(0, 10);
}

function Header({
  active,
  branchId,
}: {
  active: "orders" | "warehouse";
  branchId?: number;
}) {
  return (
    <header className="orders-topbar">
      <a className="brand" href="/dashboard">
        <BrandLogo sub="Panel de operación" />
      </a>
      <OperationsNavigation
        role={active === "warehouse" ? "WAREHOUSE" : "PV"}
        branchId={active === "warehouse" ? 1 : branchId ?? 0}
      />
    </header>
  );
}
function next(order: Order, surface: "pv" | "warehouse") {
  if (order.status === "DRAFT")
    return surface === "pv"
      ? "Confirmar o cancelar en el detalle"
      : "Esperando confirmacion del PV";
  if (order.status === "CONFIRMED")
    return surface === "warehouse"
      ? "Comenzar preparacion"
      : "Esperando preparacion de deposito";
  if (order.status === "IN_PREPARATION") {
    if (surface === "pv") return "En preparacion en deposito";
    return order.prepared_units >= order.approved_units
      ? "Listo para despacho"
      : "Continuar preparacion";
  }
  if (order.status === "DISPATCHED")
    return surface === "pv"
      ? "Registrar recepcion"
      : "Esperando recepcion del PV";
  if (order.status === "PARTIALLY_RECEIVED")
    return surface === "pv"
      ? "Recepcion parcial registrada"
      : "Esperando recepcion del PV";
  return labels[order.status];
}

function orderStepIsActive(order: Order, index: number) {
  if (index === 0) return true;
  if (order.status === "CANCELLED" || order.status === "DRAFT") return false;

  const approved = !["CONFIRMED", "RECEIVED_BY_WAREHOUSE"].includes(
    order.status,
  );
  const preparationComplete =
    ["PREPARED", "DISPATCHED", "PARTIALLY_RECEIVED", "COMPLETED"].includes(
      order.status,
    ) ||
    (order.status === "IN_PREPARATION" &&
      order.prepared_units >= order.approved_units);
  const dispatched = ["DISPATCHED", "PARTIALLY_RECEIVED", "COMPLETED"].includes(
    order.status,
  );

  if (index === 1) return approved;
  if (index === 2) return preparationComplete;
  if (index === 3) return dispatched;
  return order.status === "COMPLETED";
}

export function OrdersClient({
  warehouse = false,
  branchId,
}: {
  warehouse?: boolean;
  branchId: number;
}) {
  const [rows, setRows] = useState<Order[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [filter, setFilter] = useState("");
  const [origin, setOrigin] = useState(warehouse ? "" : String(branchId));
  const [planning, setPlanning] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showImportExcelModal, setShowImportExcelModal] = useState(false);
  const selected = filters.find((item) => item.value === filter);
  const requestId = useRef(0);
  const load = async () => {
    const id = ++requestId.current;
    try {
      const params = new URLSearchParams({ limit: "20", page: String(page) });
      if (warehouse) {
        params.set("warehouse", "1");
        if (selected?.status) params.set("status", selected.status);
        if (selected?.ready) params.set("ready", "1");
      } else {
        params.set("pv", "1");
        if (filter) params.set("status", filter);
      }
      if (warehouse && origin) params.set("origin_branch_id", origin);
      if (planning) params.set("planning_date", planning);
      if (debouncedSearch) params.set("search", debouncedSearch);
      const result = await api(`/api/orders?${params}`);
      if (id !== requestId.current) return;
      setRows(result.rows);
      setTotal(result.total);
      setSummary(result.summary ?? null);
      setError(null);
    } catch (cause) {
      if (id !== requestId.current) return;
      setError((cause as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, [filter, origin, planning, debouncedSearch, page]);
  const exportOrderFromList = async (order: Order) => {
    try {
      const fullOrder = await api(`/api/orders/${order.id}`);
      downloadOrderExcel({
        orderId: fullOrder.order_number ?? fullOrder.id,
        status: labels[fullOrder.status as Status] || fullOrder.status,
        branchLabel: branchDisplayName(fullOrder.origin_branch_id ?? 0, "PV"),
        planningDate: fullOrder.planning_date?.slice(0, 10),
        items: fullOrder.items ?? [],
      });
    } catch (err: unknown) {
      alert(
        "Error al exportar orden: " +
          (err instanceof Error ? err.message : "Error desconocido"),
      );
    }
  };
  const reset = (setter: (value: string) => void, value: string) => {
    setter(value);
    setPage(1);
  };
  const pages = Math.max(1, Math.ceil(total / 20));
  const currentBranchName = branchDisplayName(branchId, "PV");

  return (
    <main className={`orders-shell ${warehouse ? "warehouse-shell" : ""}`}>
      <Header
        active={warehouse ? "warehouse" : "orders"}
        branchId={branchId}
      />
      <section className="orders-intro">
        <div>
          <p className="page-context">
            {warehouse ? "Centro operativo" : `Sucursal ${currentBranchName}`}
          </p>
          <h1>{warehouse ? "Bandeja de depósito" : "Mis pedidos"}</h1>
          <p>
            {warehouse
              ? "Solicitudes para preparar, despachar y seguir hasta su recepción."
              : "Seguimiento de pedidos solicitados, en preparación, despachados y recibidos."}
          </p>
        </div>
        {!warehouse && (
          <div style={{ display: "flex", gap: "0.6rem", alignItems: "center" }}>
            <button
              type="button"
              className="order-secondary"
              onClick={() => setShowImportExcelModal(true)}
              style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}
            >
              📥 Importar pedido desde Excel
            </button>
            <a className="order-primary" href="/replenishment">
              + Nuevo pedido
            </a>
          </div>
        )}
      </section>

      {summary && (
        <section className="warehouse-summary">
          <button
            type="button"
            className={filter === "" ? "is-active" : ""}
            onClick={() => reset(setFilter, "")}
          >
            <span>Todos los pedidos</span>
            <strong>
              {fmt.format(
                (summary.pending ?? 0) +
                  (summary.inPreparation ?? 0) +
                  (summary.dispatched ?? 0) +
                  (summary.completed ?? 0),
              )}
            </strong>
            <small>Total en circuito</small>
          </button>
          <button
            type="button"
            className={
              filter === (warehouse ? "pending" : "CONFIRMED")
                ? "is-active"
                : ""
            }
            onClick={() =>
              reset(setFilter, warehouse ? "pending" : "CONFIRMED")
            }
          >
            <span>Pendientes</span>
            <strong>{fmt.format(summary.pending ?? 0)}</strong>
            <small>{warehouse ? "Por iniciar" : "En espera de depósito"}</small>
          </button>
          <button
            type="button"
            className={
              filter === (warehouse ? "preparing" : "IN_PREPARATION")
                ? "is-active"
                : ""
            }
            onClick={() =>
              reset(setFilter, warehouse ? "preparing" : "IN_PREPARATION")
            }
          >
            <span>En preparación</span>
            <strong>{fmt.format(summary.inPreparation ?? 0)}</strong>
            <small>{warehouse ? "En trabajo" : "Armándose en depósito"}</small>
          </button>
          <button
            type="button"
            className={
              filter === (warehouse ? "dispatched" : "DISPATCHED")
                ? "is-active"
                : ""
            }
            onClick={() =>
              reset(setFilter, warehouse ? "dispatched" : "DISPATCHED")
            }
          >
            <span>Despachados</span>
            <strong>{fmt.format(summary.dispatched ?? 0)}</strong>
            <small>{warehouse ? "Esperan PV" : "En viaje / a recibir"}</small>
          </button>
          <button
            type="button"
            className={
              filter === (warehouse ? "completed" : "COMPLETED")
                ? "is-active"
                : ""
            }
            onClick={() =>
              reset(setFilter, warehouse ? "completed" : "COMPLETED")
            }
          >
            <span>Completados</span>
            <strong>{fmt.format(summary.completed ?? 0)}</strong>
            <small>Entregados</small>
          </button>
        </section>
      )}

      <section className="orders-controls">
        <label className="search"><svg className="search-hint" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input
            value={search}
            onChange={(event) => reset(setSearch, event.target.value)}
            placeholder="Nº de pedido, artículo o descripción" aria-label="Buscar pedido"
          />
        </label>
        <label className="filter-select">
          <span>Estado</span>
          <select
            value={filter}
            onChange={(event) => reset(setFilter, event.target.value)}
          >
            {warehouse ? (
              filters.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))
            ) : (
              <>
                <option value="">Todos los estados</option>
                <option value="CONFIRMED">Pendiente de preparación</option>
                <option value="IN_PREPARATION">En preparación</option>
                <option value="DISPATCHED">Despachado</option>
                <option value="COMPLETED">Completado</option>
                <option value="CANCELLED">Cancelado</option>
              </>
            )}
          </select>
        </label>
        <label className="filter-select">
          <span>{warehouse ? "Sucursal origen" : "Sucursal"}</span>
          {warehouse ? (
            <select
              value={origin}
              onChange={(event) => reset(setOrigin, event.target.value)}
            >
              <option value="">Centro y Jardín</option>
              <option value="2">Centro</option>
              <option value="3">Jardín</option>
            </select>
          ) : (
            <select value={origin} disabled>
              <option value={String(branchId)}>
                {currentBranchName}
              </option>
            </select>
          )}
        </label>
        <label className="filter-select">
          <span>Planificación</span>
          <input
            type="date"
            value={planning}
            onChange={(event) => reset(setPlanning, event.target.value)}
          />
        </label>
        <button className="order-secondary" onClick={() => void load()}>
          Actualizar
        </button>
      </section>
      {error ? (
        <section className="orders-error">{error}</section>
      ) : (
        <section className="orders-table-panel warehouse-table-panel">
          <div className="warehouse-table-head">
            <div>
              <h2>{warehouse ? "Solicitudes de depósito" : "Listado de pedidos"}</h2>
              <span>
                {fmt.format(total)} resultado{total === 1 ? "" : "s"}
              </span>
            </div>
            <small>
              {warehouse
                ? "Las solicitudes con acción pendiente aparecen primero."
                : "Hacé click en \"Ver detalle\" para revisar productos o exportar a Excel."}
            </small>
          </div>
          <div className="orders-table-wrap">
            <table className="orders-table warehouse-table">
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Sucursal</th>
                  <th>Planificación</th>
                  <th>Fecha</th>
                  <th>Estado</th>
                  <th>Progreso</th>
                  <th>Acción siguiente</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((order) => (
                  <tr key={order.id}>
                    <td data-label="Pedido">
                      <strong>#{order.order_number ?? order.id}</strong>
                      <small>
                        {order.item_count} producto
                        {order.item_count === 1 ? "" : "s"}
                      </small>
                    </td>
                    <td data-label="Sucursal">
                      {branchDisplayName(order.origin_branch_id ?? 0, "PV")}
                    </td>
                    <td data-label="Planificación">
                      {order.planning_date
                        ? new Date(order.planning_date).toLocaleDateString(
                            "es-AR",
                            { timeZone: "UTC" },
                          )
                        : "-"}
                    </td>
                    <td data-label="Fecha">
                      {new Date(order.created_at).toLocaleDateString("es-AR")}
                    </td>
                    <td data-label="Estado">
                      <span
                        className={`order-status ${order.status.toLowerCase()}`}
                      >
                        {labels[order.status]}
                      </span>
                    </td>
                    <td data-label="Progreso">
                      <div className="order-progress">
                        <strong>
                          {fmt.format(order.requested_units)} solicitado
                        </strong>
                        <small>
                          Aprob. {fmt.format(order.approved_units)} · Prep.{" "}
                          {fmt.format(order.prepared_units)} · Desp.{" "}
                          {fmt.format(order.dispatched_units)}
                          {order.status === "COMPLETED"
                            ? ` · Rec. ${fmt.format(order.received_units)}`
                            : ""}
                        </small>
                      </div>
                    </td>
                    <td data-label="Acción">
                      <span
                        className={`next-action ${order.status.toLowerCase()}`}
                      >
                        {next(order, warehouse ? "warehouse" : "pv")}
                      </span>
                    </td>
                    <td data-label="Acciones">
                      <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                        <a
                          className="order-link"
                          href={
                            warehouse
                              ? `/orders/warehouse/${order.id}`
                              : `/orders/${order.id}`
                          }
                        >
                          Ver detalle
                        </a>
                        <button
                          type="button"
                          className="order-export-btn-sm"
                          onClick={() => void exportOrderFromList(order)}
                          title={`Exportar pedido #${order.order_number ?? order.id} a Excel (.xlsx)`}
                        >
                          Excel
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && (
            <div className="orders-empty-state">
              <span className="empty-emoji">📦</span>
              <h3>No se encontraron pedidos</h3>
              <p>
                {search || filter || planning
                  ? "No hay pedidos que coincidan con los filtros aplicados. Podés limpiar la búsqueda o cambiar el estado."
                  : "No tenés ningún pedido en curso para esta sucursal."}
              </p>
              {!warehouse && !search && !filter && !planning && (
                <a className="order-primary" href="/replenishment">
                  + Crear nuevo pedido desde Reposición
                </a>
              )}
            </div>
          )}
          {pages > 1 && (
            <div className="orders-pagination">
              <span>
                Pagina {page} de {pages}
              </span>
              <div className="pagination-controls">
                <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                  Anterior
                </button>
                <button
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Excel Import Modal */}
      <ExcelImportModal
        isOpen={showImportExcelModal}
        onClose={() => setShowImportExcelModal(false)}
        branchId={branchId}
        planningDate={planning || nextSaturdayStr()}
        onOrderCreated={() => {
          void load();
        }}
      />
    </main>
  );
}

export function OrderDetailClient({
  orderId,
  surface,
  branchId,
}: {
  orderId: number;
  surface: "pv" | "warehouse";
  branchId: number;
}) {
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState<Record<number, number>>({});
  const [operationalValues, setOperationalValues] = useState<Record<string, string>>({});
  const load = async () => {
    try {
      const result = await api(`/api/orders/${orderId}`);
      setOrder(result);
      setValues({});
      setOperationalValues({});
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, [orderId]);
  const mutate = async (path: string, init?: RequestInit) => {
    setBusy(true);
    try {
      await api(path, init);
      await load();
    } catch (cause) {
      setValues({});
      setOperationalValues({});
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!order)
    return (
      <main className="orders-shell">
        <Header
          active={surface === "warehouse" ? "warehouse" : "orders"}
          branchId={branchId}
        />
        {/* QA-025: si la carga falló (ej. pedido inexistente) el skeleton no puede
            quedar girando para siempre — se muestra el error con salida a la lista. */}
        {error ? (
          <section className="orders-error">
            <p>{error}</p>
            <a className="order-link" href={surface === "warehouse" ? "/orders/warehouse" : "/orders"}>
              Volver a pedidos
            </a>
          </section>
        ) : (
          <div className="orders-loading">
            <div className="skeleton" />
          </div>
        )}
      </main>
    );
  const operational =
    surface === "warehouse" && order.status === "IN_PREPARATION";
  const difference =
    order.status === "COMPLETED" &&
    order.items?.some(
      (item) =>
        item.dispatched_quantity !== null &&
        item.received_quantity !== null &&
        item.received_quantity < item.dispatched_quantity,
    );
  const update = (
    item: Item,
    field: "approved_quantity" | "prepared_quantity",
    value: number,
  ) =>
    void mutate(`/api/orders/${order.id}/items/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ [field]: value }),
    });
  const fulfill = (
    action: "dispatch" | "complete",
    field: "dispatched_quantity" | "received_quantity",
  ) =>
    void mutate(`/api/orders/${order.id}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items:
          order.items?.map((item) => ({
            item_id: item.id,
            quantity: values[item.id] ?? item[field] ?? (field === "dispatched_quantity" ? item.prepared_quantity : item.dispatched_quantity) ?? 0,
          })) ?? [],
      }),
    });
  const input = (
    item: Item,
    field: "dispatched_quantity" | "received_quantity",
    maximum: number,
  ) => {
    const fallback = field === "dispatched_quantity" ? item.prepared_quantity : item.dispatched_quantity;
    return (
      <input
        className="quantity-input"
        type="number"
        min="0"
        max={maximum}
        step="any"
        value={values[item.id] ?? item[field] ?? fallback ?? ""}
        onChange={(event) =>
          setValues((current) => ({
            ...current,
            [item.id]: Number(event.target.value),
          }))
        }
      />
    );
  };
  const operationalInput = (
    item: Item,
    field: "approved_quantity" | "prepared_quantity",
    maximum: number,
  ) => {
    const key = `${item.id}:${field}`;
    const persisted = item[field] === null ? "" : String(item[field]);
    return (
      <input
        className="quantity-input"
        type="number"
        min="0"
        max={maximum}
        step="any"
        value={operationalValues[key] ?? persisted}
        onChange={(event) =>
          setOperationalValues((current) => ({
            ...current,
            [key]: event.target.value,
          }))
        }
        onBlur={(event) => {
          const raw = event.target.value.trim();
          setOperationalValues((current) => {
            const nextValues = { ...current };
            delete nextValues[key];
            return nextValues;
          });
          if (!raw || raw === persisted) return;
          const value = Number(raw);
          if (Number.isFinite(value)) update(item, field, value);
        }}
      />
    );
  };
  const cancelOrder = () => {
    const statusText = labels[order.status] ?? order.status;
    if (
      window.confirm(
        `El pedido #${order.order_number ?? order.id} está actualmente en estado "${statusText}". ¿Confirmás cancelarlo? Esta acción no se puede deshacer.`,
      )
    )
      void mutate(`/api/orders/${order.id}/cancel`, { method: "POST" });
  };
  const confirmDraft = () => {
    if (
      window.confirm(
        `Confirmar el pedido #${order.order_number ?? order.id} y enviarlo al depósito?`,
      )
    )
      void mutate(`/api/orders/${order.id}/confirm`, { method: "POST" });
  };
  const action =
    surface === "warehouse" ? (
      order.status === "CONFIRMED" ? (
        <button
          className="order-primary"
          disabled={busy}
          onClick={() =>
            void mutate(`/api/orders/${order.id}/prepare`, { method: "POST" })
          }
        >
          Comenzar preparacion
        </button>
      ) : order.status === "IN_PREPARATION" ? (
        <button
          className="order-primary"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                "El despacho registra las cantidades efectivamente enviadas al PV.",
              )
            )
              fulfill("dispatch", "dispatched_quantity");
          }}
        >
          Registrar despacho
        </button>
      ) : null
    ) : (
      <>
        {order.status === "DRAFT" && (
          <button
            className="order-primary"
            disabled={busy || order.item_count === 0}
            title={
              order.item_count === 0
                ? "El pedido necesita al menos un producto para confirmarse."
                : undefined
            }
            onClick={confirmDraft}
          >
            Confirmar pedido
          </button>
        )}
        {(order.status === "DRAFT" || order.status === "CONFIRMED") && (
          <button
            className="order-secondary"
            disabled={busy}
            onClick={cancelOrder}
          >
            Cancelar pedido
          </button>
        )}
        {order.status === "DISPATCHED" && (
          <button
            className="order-primary"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm("Registrar la recepcion y completar esta solicitud?")
              )
                fulfill("complete", "received_quantity");
            }}
          >
            Registrar recepcion
          </button>
        )}
      </>
    );
  return (
    <main className="orders-shell warehouse-detail-shell">
      <Header
        active={surface === "warehouse" ? "warehouse" : "orders"}
        branchId={branchId}
      />
      <section className="orders-intro">
        <div>
          <a
            className="back-link"
            href={surface === "warehouse" ? "/orders/warehouse" : "/orders"}
          >
            Volver
          </a>
          <p className="page-context">Solicitud interna #{order.order_number ?? order.id}</p>
          <h1>
            {branchDisplayName(order.origin_branch_id ?? 0, "PV")} a deposito
          </h1>
          <p>
            Planificacion {order.planning_date?.slice(0, 10)} · Creada{" "}
            {new Date(order.created_at).toLocaleDateString("es-AR")}
          </p>
        </div>
        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="order-export-btn"
            onClick={() =>
              downloadOrderExcel({
                orderId: order.order_number ?? order.id,
                status: difference ? "Completado con diferencia" : labels[order.status],
                branchLabel: branchDisplayName(order.origin_branch_id ?? 0, "PV"),
                planningDate: order.planning_date?.slice(0, 10),
                items: order.items ?? [],
              })
            }
            title="Exportar este pedido a planilla Excel (.xlsx)"
          >
            📊 Exportar a Excel
          </button>
          <span className={`order-status ${order.status.toLowerCase()}`}>
            {difference ? "Completado con diferencia" : labels[order.status]}
          </span>
        </div>
      </section>
      {error && <section className="orders-error">{error}</section>}
      <section className="order-steps">
        {["Solicitada", "Aprobada", "Preparada", "Despachada", "Recibida"].map(
          (label, index) => (
            <div
              key={label}
              className={orderStepIsActive(order, index) ? "is-active" : ""}
            >
              <span>
                {index === 0 || order.status === "COMPLETED" ? "✓" : ""}
              </span>
              <strong>{label}</strong>
            </div>
          ),
        )}
      </section>
      <section className="order-detail-grid">
        <div className="orders-table-panel">
          <div className="order-detail-head">
            <div>
              <h2>Preparacion por producto</h2>
              <span>
                Solicitado, aprobado, preparado y despachado son cantidades
                operativas.
              </span>
            </div>
            <small>
              El stock registrado en deposito es informativo y no limita
              automaticamente.
            </small>
          </div>
          <div className="orders-table-wrap">
            <table className="orders-table preparation-table">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>Presentación</th>
                  <th>Rubro</th>
                  <th>Stock Depósito</th>
                  <th>Solicitado</th>
                  <th>Aprobado</th>
                  <th>Preparado</th>
                  <th>Despachado</th>
                  <th>Recibido</th>
                </tr>
              </thead>
              <tbody>
                {order.items?.map((item) => {
                  const isBulto = Boolean(item.package_units && item.package_units > 1);
                  return (
                  <tr key={item.id}>
                    <td data-label="Producto">
                      <strong>{item.product_name_snapshot}</strong>
                      <small>
                        #{item.article_id}
                        {item.supplier_code ? ` · Prov. ${item.supplier_code}` : ""}
                        {item.unit_measure_snapshot ? ` · ${item.unit_measure_snapshot}` : ""}
                      </small>
                      <div style={{ marginTop: "4px" }}>
                        <span className={`presentation-badge ${isBulto ? "bulto" : "unidad"}`}>
                          📦 {item.presentation_display || "Unidad"}
                        </span>
                      </div>
                    </td>
                    <td data-label="Presentación">
                      <span className={`presentation-badge ${isBulto ? "bulto" : "unidad"}`}>
                        {item.presentation_display || "Unidad"}
                      </span>
                    </td>
                    <td data-label="Rubro">
                      <span className="rubro-tag">
                        {item.rubro || "Sin rubro"}
                      </span>
                    </td>
                    <td data-label="Stock Depósito">
                      {item.stock_depot !== null && item.stock_depot !== undefined
                        ? `${fmt.format(item.stock_depot)} u.`
                        : "-"}
                    </td>
                    <td data-label="Solicitado" className="suggested-value">
                      {fmt.format(item.requested_quantity)}
                    </td>
                    <td data-label="Aprobado">
                      {operational ? (
                        operationalInput(
                          item,
                          "approved_quantity",
                          item.requested_quantity,
                        )
                      ) : item.approved_quantity === null ? (
                        "-"
                      ) : (
                        fmt.format(item.approved_quantity)
                      )}
                    </td>
                    <td data-label="Preparado">
                      {operational ? (
                        <>
                          {operationalInput(
                            item,
                            "prepared_quantity",
                            item.approved_quantity ?? 0,
                          )}
                          <small>
                            Pendiente{" "}
                            {fmt.format(
                              Math.max(
                                0,
                                (item.approved_quantity ?? 0) -
                                  (item.prepared_quantity ?? 0),
                              ),
                            )}
                          </small>
                        </>
                      ) : item.prepared_quantity === null ? (
                        "-"
                      ) : (
                        fmt.format(item.prepared_quantity)
                      )}
                    </td>
                    <td data-label="Despachado">
                      {operational
                        ? input(
                            item,
                            "dispatched_quantity",
                            item.prepared_quantity ?? 0,
                          )
                        : item.dispatched_quantity === null
                          ? "-"
                          : fmt.format(item.dispatched_quantity)}
                    </td>
                    <td data-label="Recibido">
                      {surface === "pv" && order.status === "DISPATCHED"
                        ? input(
                            item,
                            "received_quantity",
                            item.dispatched_quantity ?? 0,
                          )
                        : item.received_quantity === null
                          ? "-"
                          : fmt.format(item.received_quantity)}
                      {item.dispatched_quantity !== null &&
                      item.received_quantity !== null &&
                      item.dispatched_quantity !== item.received_quantity ? (
                        <small className="negative-number">
                          Diferencia{" "}
                          {fmt.format(
                            item.dispatched_quantity - item.received_quantity,
                          )}
                        </small>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
              </tbody>
            </table>
          </div>
        </div>
        <aside className="order-side">
          <h2>{surface === "pv" ? "Acciones del PV" : "Accion operativa"}</h2>
          <p>
            {surface === "pv"
              ? order.status === "DRAFT"
                ? "El pedido todavía no fue confirmado. Podés confirmarlo o cancelarlo desde esta sucursal."
                : order.status === "CONFIRMED"
                  ? "El pedido espera que depósito comience la preparación. Podés cancelarlo mientras siga en este estado."
                  : order.status === "DISPATCHED"
                    ? "El despacho fue registrado. Verificá las cantidades y confirmá la recepción."
                    : "La recepcion se habilita cuando deposito despacha."
              : operational
                ? "Registra aprobado y preparado. Luego carga explicitamente lo que se despacha."
                : order.status === "DISPATCHED"
                  ? "El despacho fue registrado. La recepcion corresponde exclusivamente al PV."
                  : next(order, surface)}
          </p>
          <div className="order-actions">{action}</div>
          <div className="warehouse-stock-note">
            <strong>Stock registrado en deposito</strong>
            <span>
              El valor mostrado es el saldo actual registrado en depósito, no
              una foto histórica de esta solicitud. Es informativo: no se
              realizan reservas ni descuentos automaticos.
            </span>
          </div>
          <h2>Actividad</h2>
          <ol className="order-events">
            {order.events?.map((event) => (
              <li key={event.id}>
                <strong>{events[event.event_type] || event.event_type}</strong>
                <span>
                  {activityActorLabel(event)} · {new Date(event.created_at).toLocaleString("es-AR")}
                </span>
              </li>
            ))}
          </ol>
        </aside>
      </section>
    </main>
  );
}
