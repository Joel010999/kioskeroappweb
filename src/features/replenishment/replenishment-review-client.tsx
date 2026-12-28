"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useMemo } from "react";
import {
  branchDisplayName,
  OperationsNavigation,
} from "@/features/navigation/operations-navigation";
import {
  collectRubroExportItems,
  downloadReplenishmentExcel,
  isEligibleForReplenishmentExcel,
  type ReplenishmentExportItem,
} from "@/features/excel/order-export";
import { isSinRubro } from "@/server/catalog/rubros";
import { getNextPlanningSaturday } from "@/server/analytics/weekly-replenishment-rules";
import { buildCompleteSelection } from "@/features/replenishment/complete-selection";
import { mapWithConcurrency } from "@/features/replenishment/export-batch";
import { ExcelImportModal } from "@/features/orders/excel-import-modal";
import { BrandLogo } from "@/features/navigation/brand-logo";

type Status =
  | "SUGGESTION_AVAILABLE"
  | "NO_SUGGESTION"
  | "INSUFFICIENT_HISTORY"
  | "NEGATIVE_STOCK"
  | "IRREGULAR_DEMAND"
  | "NO_DEMAND";
type Filter =
  | ""
  | "WITH_SUGGESTION"
  | "NO_SUGGESTION"
  | "REVIEW_REQUIRED"
  | "NO_DEMAND"
  | "INSUFFICIENT_HISTORY"
  | "IRREGULAR_DEMAND"
  | "ZERO_STOCK"
  | "NEGATIVE_STOCK"
  | "DEPOT_POSITIVE"
  | "DEPOT_ZERO"
  | "DEPOT_NEGATIVE"
  | "DEPOT_NO_ROW"
  | "DEPOT_NOT_POSITIVE"
  | "SUGGESTION_EXCEEDS_DEPOT"
  | "SUPPLY_DEPOT"
  | "SUPPLY_DIRECT_SUPPLIER"
  | "SUPPLY_UNDEFINED"
  | "TO_REPLENISH"
  | "INACTIVE";
type Sort =
  | "SUGGESTED_DESC"
  | "DEMAND_DESC"
  | "STOCK_ASC"
  | "DEPOT_GAP_DESC"
  | "RUBRO_ASC";
type DepotState =
  | "DEPOT_STOCK_POSITIVE"
  | "DEPOT_STOCK_ZERO"
  | "DEPOT_STOCK_NEGATIVE"
  | "DEPOT_NO_ROW";
type SupplyMode = "DEPOT" | "DIRECT_SUPPLIER" | "UNDEFINED";
type Item = {
  article_id: number;
  description: string | null;
  supplier_code: string | null;
  classification_code: string | null;
  rubro?: string | null;
  unit_measure: string | null;
  package_units?: number | null;
  presentation?: string | null;
  presentation_display?: string | null;
  is_active?: boolean;
  stock_current: number;
  stock_depot: number | null;
  depot_stock_state: DepotState;
  supply_mode: SupplyMode;
  weekly_demand: number | null;
  base_stock?: number | null;
  pending_order_quantity?: number;
  depot_committed_quantity?: number;
  history_cutoff_date?: string | null;
  target_stock: number | null;
  suggested_quantity: number | null;
  requested_quantity: number;
  active_weeks: number;
  status: Status;
};
type Response = {
  planning_date: string;
  location: { branch_id: number; label: string };
  window_weeks: number;
  coverage_days?: number;
  total: number;
  rubros?: string[];
  suppliers?: Array<string | { code: string; name?: string }>;
  items: Item[];
  page: number;
  page_size: number;
};

const units = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

export function normalizeSupplierCodes(
  suppliers?: Array<string | { code: string; name?: string }>,
): string[] {
  if (!suppliers || !Array.isArray(suppliers)) return [];
  const set = new Set<string>();
  for (const s of suppliers) {
    const raw = typeof s === "string" ? s : (s?.code ?? "");
    const code = raw.trim();
    if (
      code &&
      code.toLowerCase() !== "undefined" &&
      code.toLowerCase() !== "null" &&
      code !== "__SIN_PROVEEDOR__"
    ) {
      set.add(code);
    }
  }
  return Array.from(set).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
}

function matchesSupplierFilter(
  supplierCode: string | null | undefined,
  supplierFilter: string,
): boolean {
  const code = supplierCode?.trim() ?? "";
  if (
    supplierFilter === "__SIN_PROVEEDOR__" ||
    supplierFilter === "SIN_PROVEEDOR" ||
    supplierFilter === "SIN PROVEEDOR"
  ) {
    return (
      !code ||
      code === "SIN PROVEEDOR" ||
      code === "__SIN_PROVEEDOR__"
    );
  }
  return code === supplierFilter.trim();
}
const statusLabel: Record<Status, string> = {
  SUGGESTION_AVAILABLE: "Sugerencia disponible",
  NO_SUGGESTION: "Sin sugerencia",
  INSUFFICIENT_HISTORY: "Historial insuficiente",
  NEGATIVE_STOCK: "Saldo negativo · Revisión manual",
  IRREGULAR_DEMAND: "Demanda irregular · Revisar",
  NO_DEMAND: "Sin demanda reciente",
};
const depotLabel: Record<DepotState, string> = {
  DEPOT_STOCK_POSITIVE: "Stock positivo",
  DEPOT_STOCK_ZERO: "Stock cero",
  DEPOT_STOCK_NEGATIVE: "Stock negativo",
  DEPOT_NO_ROW: "Sin registro",
};
const quickFilters: Array<[Filter, string]> = [
  ["", "Todos"],
  ["TO_REPLENISH", "A reponer (incl. negativos)"],
  ["WITH_SUGGESTION", "Con sugerencia"],
  ["REVIEW_REQUIRED", "Revisión manual"],
  ["NEGATIVE_STOCK", "Stock negativo"],
  ["NO_DEMAND", "Sin demanda"],
  ["DEPOT_NOT_POSITIVE", "Depósito sin stock"],
  ["SUGGESTION_EXCEEDS_DEPOT", "Sugerida > depósito"],
];
const filters: Array<[Filter, string]> = [
  ["", "Todos los activos"],
  ["TO_REPLENISH", "A reponer (con sugerencia o stock negativo)"],
  ["WITH_SUGGESTION", "Solo con sugerencia calculada"],
  ["NO_SUGGESTION", "Sin sugerencia (stock cubierto)"],
  ["REVIEW_REQUIRED", "Revisión manual"],
  ["NO_DEMAND", "Sin demanda reciente"],
  ["INSUFFICIENT_HISTORY", "Historial insuficiente"],
  ["IRREGULAR_DEMAND", "Demanda irregular"],
  ["NEGATIVE_STOCK", "Saldo PV negativo"],
  ["DEPOT_POSITIVE", "Depósito positivo"],
  ["DEPOT_ZERO", "Depósito cero"],
  ["DEPOT_NEGATIVE", "Depósito negativo"],
  ["DEPOT_NO_ROW", "Depósito sin registro"],
  ["DEPOT_NOT_POSITIVE", "Depósito sin stock"],
  ["SUGGESTION_EXCEEDS_DEPOT", "Sugerida > stock depósito"],
  ["INACTIVE", "Artículos inactivos (Estado ≠ 1)"],
];

function nextSaturday() {
  return getNextPlanningSaturday();
}
function requestedKey(
  branchId: string,
  planningDate: string,
  articleId: number,
) {
  return `${branchId}:${planningDate}:${articleId}`;
}

function makeIdempotencyToken(branchId: string, planningDate: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `kioskero-${branchId}-${planningDate}-${Date.now()}`;
}

const draftStorageKey = (branchId: string, planningDate: string) =>
  `kioskero_draft_v1_${branchId}_${planningDate}`;

type PreparedSelection = ReturnType<typeof buildCompleteSelection>;

type StoredDraft = {
  requested?: Record<string, number>;
  edited?: Record<string, true>;
  selected?: Record<string, boolean>;
  selectedItems?: Record<
    string,
    {
      article_id: number;
      requested_quantity: number;
      supply_mode: SupplyMode;
    }
  >;
  itemRegistry?: Record<number, ReplenishmentExportItem>;
};

function readDraftFromStorage(
  branchId: string,
  planningDate: string,
): StoredDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = localStorage.getItem(draftStorageKey(branchId, planningDate));
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === "object") return parsed as StoredDraft;
    }
  } catch {}
  return null;
}

export function ReplenishmentReviewClient({
  authorizedBranchId,
}: {
  authorizedBranchId: number;
}) {
  const branchId = String(authorizedBranchId);
  const branchName = branchDisplayName(authorizedBranchId, "PV");
  const [planningDate, setPlanningDate] = useState(nextSaturday);
  const [filter, setFilter] = useState<Filter>("TO_REPLENISH");
  const [rubro, setRubro] = useState<string>("");
  const [supplier, setSupplier] = useState<string>("");
  const [sort, setSort] = useState<Sort>("RUBRO_ASC");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Response | null>(null);
  const [allRubros, setAllRubros] = useState<string[]>([]);
  const [allSuppliers, setAllSuppliers] = useState<string[]>([]);
  const displayedRubros = useMemo(
    () => allRubros.filter((r) => !isSinRubro(r)),
    [allRubros],
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authError, setAuthError] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showImportExcelModal, setShowImportExcelModal] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [showRestoreAllModal, setShowRestoreAllModal] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportPreview, setExportPreview] = useState<PreparedSelection | null>(null);
  const [exportPreviewLoading, setExportPreviewLoading] = useState(false);
  const [exportPreviewError, setExportPreviewError] = useState<string | null>(null);
  const exportPreviewVersion = useRef(0);
  const [reloadCounter, setReloadCounter] = useState(0);

  const [requested, setRequested] = useState<Record<string, number>>(() => {
    const draft = readDraftFromStorage(branchId, nextSaturday());
    return draft?.requested ?? {};
  });
  const requestedRef = useRef(requested);
  useEffect(() => {
    requestedRef.current = requested;
  }, [requested]);

  const [edited, setEdited] = useState<Record<string, true>>(() => {
    const draft = readDraftFromStorage(branchId, nextSaturday());
    return draft?.edited ?? {};
  });
  const [selected, setSelected] = useState<Record<string, boolean>>(() => {
    const draft = readDraftFromStorage(branchId, nextSaturday());
    return draft?.selected ?? {};
  });
  const selectedRef = useRef<Record<string, boolean>>({});

  const [selectedItems, setSelectedItems] = useState<
    Record<
      string,
      {
        article_id: number;
        requested_quantity: number;
        supply_mode: SupplyMode;
      }
    >
  >(() => {
    const draft = readDraftFromStorage(branchId, nextSaturday());
    return draft?.selectedItems ?? {};
  });

  const [itemRegistry, setItemRegistry] = useState<
    Record<number, ReplenishmentExportItem>
  >(() => {
    const draft = readDraftFromStorage(branchId, nextSaturday());
    return draft?.itemRegistry ?? {};
  });

  const [draftRestored, setDraftRestored] = useState<boolean>(() => {
    const draft = readDraftFromStorage(branchId, nextSaturday());
    return Boolean(draft?.edited && Object.keys(draft.edited).length > 0);
  });

  const [confirming, setConfirming] = useState(false);
  const [preparedConfirmation, setPreparedConfirmation] =
    useState<PreparedSelection | null>(null);
  // QA-051: el token de idempotencia se genera al abrir el modal de confirmación y se
  // reutiliza en cada ejecución dentro de la misma sesión del modal. Así, un reintento
  // (doble clic, error de red) no duplica el pedido, pero cerrar y volver a abrir el
  // modal sí crea un nuevo intento — permite múltiples pedidos en la misma semana.
  const [confirmToken, setConfirmToken] = useState<string | null>(null);
  const [preparingSelection, setPreparingSelection] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<number | null>(null);
  const [confirmedOrderId, setConfirmedOrderId] = useState<number | null>(null);
  const [existingOrder, setExistingOrder] = useState<{
    id: number;
    orderNumber: number;
    branchId: string;
    planningDate: string;
  } | null>(null);
  const requestVersion = useRef(0);
  const currentExistingOrder =
    existingOrder?.branchId === branchId &&
    existingOrder.planningDate === planningDate
      ? existingOrder
      : null;

  const handlePlanningDateChange = (newDate: string) => {
    setLoading(true);
    setPlanningDate(newDate);
    setPage(1);
    setConfirmedOrder(null);
    setConfirmedOrderId(null);
    const draft = readDraftFromStorage(branchId, newDate);
    setRequested(draft?.requested ?? {});
    setEdited(draft?.edited ?? {});
    setSelected(draft?.selected ?? {});
    selectedRef.current = draft?.selected ?? {};
    setSelectedItems(draft?.selectedItems ?? {});
    setItemRegistry(draft?.itemRegistry ?? {});
    setDraftRestored(Boolean(draft?.edited && Object.keys(draft.edited).length > 0));
  };

  // Persist draft to localStorage on any change
  useEffect(() => {
    try {
      const hasContent =
        Object.keys(requested).length > 0 ||
        Object.keys(selectedItems).length > 0 ||
        Object.keys(edited).length > 0;
      if (hasContent) {
        localStorage.setItem(
          draftStorageKey(branchId, planningDate),
          JSON.stringify({
            requested,
            edited,
            selected,
            selectedItems,
            itemRegistry,
            savedAt: Date.now(),
          }),
        );
      }
    } catch {
      // Ignore quota errors
    }
  }, [
    branchId,
    planningDate,
    requested,
    edited,
    selected,
    selectedItems,
    itemRegistry,
  ]);

  const clearDraft = () => {
    try {
      localStorage.removeItem(draftStorageKey(branchId, planningDate));
    } catch {}
    setRequested({});
    setEdited({});
    setSelected({});
    selectedRef.current = {};
    setSelectedItems({});
    setDraftRestored(false);
    setReloadCounter((c) => c + 1);
  };

  useEffect(() => {
    const version = requestVersion.current + 1;
    requestVersion.current = version;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const params = new URLSearchParams({
        branch_id: branchId,
        planning_date: planningDate,
        page: String(page),
        page_size: "50",
        sort,
      });
      if (filter) params.set("filter", filter);
      if (search) params.set("search", search);
      if (rubro) params.set("rubro", rubro);
      if (supplier) params.set("supplier", supplier);
      const existingOrderParams = new URLSearchParams({
        pv: "1",
        active: "1",
        planning_date: planningDate,
        limit: "1",
      });
      if (supplier) existingOrderParams.set("target_supplier", supplier);

      try {
        setLoading(true);
        const [response, existingResponse] = await Promise.all([
          fetch(`/api/replenishment/weekly?${params}`, {
            signal: controller.signal,
          }),
          fetch(`/api/orders?${existingOrderParams}`, {
            signal: controller.signal,
          }),
        ]);
        const result = await response.json();
        const existing = await existingResponse.json();
        if (controller.signal.aborted || version !== requestVersion.current)
          return;

        if (response.status === 401 || result.error === "UNAUTHENTICATED") {
          setAuthError(true);
          throw new Error(
            result.message ||
              "Tu sesión ha expirado o requiere autenticación. Tus cantidades ingresadas están guardadas de forma segura en este navegador.",
          );
        }

        if (!response.ok)
          throw new Error(
            result.message ||
              result.error ||
              "No pudimos cargar la revisión semanal.",
          );
        if (!existingResponse.ok)
          throw new Error(
            existing.message ||
              existing.error ||
              "No pudimos consultar las solicitudes existentes.",
          );

        setData(result);
        if (result.rubros && Array.isArray(result.rubros)) {
          setAllRubros(result.rubros);
        }
        if (result.suppliers && Array.isArray(result.suppliers)) {
          setAllSuppliers(normalizeSupplierCodes(result.suppliers));
        }
        setAuthError(false);
        setError(null);

        // Update item registry with metadata
        setItemRegistry((current) => {
          const next = { ...current };
          for (const item of result.items as Item[]) {
            const key = requestedKey(branchId, planningDate, item.article_id);
            const reqVal = requestedRef.current[key] ?? item.requested_quantity;
            next[item.article_id] = {
              article_id: item.article_id,
              description: item.description,
              rubro: item.rubro ?? item.classification_code ?? null,
              classification_code: item.classification_code,
              stock_current: item.stock_current,
              stock_depot: item.stock_depot,
              suggested_quantity: item.suggested_quantity,
              requested_quantity: reqVal,
              supply_mode: item.supply_mode,
              supplier_code: item.supplier_code,
              unit_measure: item.unit_measure,
              package_units: item.package_units,
              presentation: item.presentation,
              presentation_display: item.presentation_display,
            };
          }
          return next;
        });

        setSelected((current) => {
          const next = { ...current };
          for (const item of result.items as Item[]) {
            const key = requestedKey(branchId, planningDate, item.article_id);
            if (next[key] === undefined)
              next[key] =
                (item.supply_mode === "DEPOT" ||
                  item.supply_mode === "UNDEFINED") &&
                item.requested_quantity > 0;
            else if (item.supply_mode === "DIRECT_SUPPLIER") next[key] = false;
          }
          selectedRef.current = next;
          return next;
        });

        setSelectedItems((current) => {
          const next = { ...current };
          for (const item of result.items as Item[]) {
            const key = requestedKey(branchId, planningDate, item.article_id);
            if (item.supply_mode === "DIRECT_SUPPLIER") delete next[key];
            else if (selectedRef.current[key] && !next[key]) {
              const reqVal = requestedRef.current[key] ?? item.requested_quantity;
              next[key] = {
                article_id: item.article_id,
                requested_quantity: reqVal,
                supply_mode: item.supply_mode,
              };
            }
          }
          return next;
        });

        const existingRow = existing.rows?.[0];
        setExistingOrder(
          existingRow
            ? {
                id: Number(existingRow.id),
                orderNumber: Number(existingRow.order_number ?? existingRow.id),
                branchId,
                planningDate,
              }
            : null,
        );
      } catch (cause) {
        if (
          !controller.signal.aborted &&
          version === requestVersion.current &&
          (cause as Error).name !== "AbortError"
        )
          setError((cause as Error).message);
      } finally {
        if (!controller.signal.aborted && version === requestVersion.current)
          setLoading(false);
      }
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    branchId,
    planningDate,
    filter,
    sort,
    search,
    rubro,
    supplier,
    page,
    reloadCounter,
  ]);

  const resetPage = <T extends string>(
    setter: (value: T) => void,
    value: T,
  ) => {
    setLoading(true);
    setter(value);
    setPage(1);
  };

  const valueFor = (item: Item) =>
    requested[requestedKey(branchId, planningDate, item.article_id)] ??
    item.requested_quantity;

  const selectedFor = (item: Item) =>
    (item.supply_mode === "DEPOT" || item.supply_mode === "UNDEFINED") &&
    (selected[requestedKey(branchId, planningDate, item.article_id)] ??
      valueFor(item) > 0);

  const globalSelections = Object.entries(selectedItems)
    .filter(
      ([key, item]) =>
        key.startsWith(`${branchId}:${planningDate}:`) &&
        (item.supply_mode === "DEPOT" || item.supply_mode === "UNDEFINED"),
    )
    .map(([, item]) => item);

  const activeOrderSelections = useMemo(() => {
    if (!supplier) {
      return globalSelections;
    }
    return globalSelections.filter((sel) => {
      const meta = itemRegistry[sel.article_id];
      const supCode =
        meta?.supplier_code ??
        data?.items.find((i) => i.article_id === sel.article_id)?.supplier_code ??
        null;
      return matchesSupplierFilter(supCode, supplier);
    });
  }, [globalSelections, supplier, itemRegistry, data]);

  const globalEditedCount = Object.keys(edited).filter(
    (key) =>
      key.startsWith(`${branchId}:${planningDate}:`) && selectedItems[key],
  ).length;

  const toggleSelection = (item: Item, checked: boolean) => {
    if (item.supply_mode === "DIRECT_SUPPLIER") return;
    const key = requestedKey(branchId, planningDate, item.article_id);
    setSelected((current) => {
      const next = { ...current, [key]: checked };
      selectedRef.current = next;
      return next;
    });
    setSelectedItems((current) => {
      const next = { ...current };
      if (checked)
        next[key] = {
          article_id: item.article_id,
          requested_quantity: valueFor(item),
          supply_mode: item.supply_mode,
        };
      else delete next[key];
      return next;
    });
  };

  const setQuantity = (item: Item, value: number) => {
    const key = requestedKey(branchId, planningDate, item.article_id);
    setRequested((current) => ({ ...current, [key]: value }));
    const isEligible =
      item.supply_mode === "DEPOT" || item.supply_mode === "UNDEFINED";
    if (isEligible) {
      if (value > 0) {
        setSelected((current) => {
          const next = { ...current, [key]: true };
          selectedRef.current = next;
          return next;
        });
        setSelectedItems((current) => ({
          ...current,
          [key]: {
            article_id: item.article_id,
            requested_quantity: value,
            supply_mode: item.supply_mode,
          },
        }));
      } else {
        setSelected((current) => {
          const next = { ...current, [key]: false };
          selectedRef.current = next;
          return next;
        });
        setSelectedItems((current) => {
          const next = { ...current };
          delete next[key];
          return next;
        });
      }
    }
    setItemRegistry((current) => ({
      ...current,
      [item.article_id]: {
        ...(current[item.article_id] || {
          article_id: item.article_id,
          description: item.description,
          rubro: item.rubro ?? item.classification_code ?? null,
          classification_code: item.classification_code,
          stock_current: item.stock_current,
          stock_depot: item.stock_depot,
          suggested_quantity: item.suggested_quantity,
          supply_mode: item.supply_mode,
          supplier_code: item.supplier_code,
          unit_measure: item.unit_measure,
          package_units: item.package_units,
          presentation: item.presentation,
          presentation_display: item.presentation_display,
        }),
        requested_quantity: value,
      },
    }));
    setEdited((current) => ({ ...current, [key]: true }));
  };

  const restore = (item: Item) => {
    const key = requestedKey(branchId, planningDate, item.article_id);
    const sug = item.suggested_quantity ?? 0;
    setRequested((current) => ({
      ...current,
      [key]: sug,
    }));
    setEdited((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    const isEligible =
      (item.supply_mode === "DEPOT" || item.supply_mode === "UNDEFINED") &&
      sug > 0;
    setSelected((current) => {
      const next = { ...current, [key]: isEligible };
      selectedRef.current = next;
      return next;
    });
    setSelectedItems((current) => {
      const next = { ...current };
      if (isEligible) {
        next[key] = {
          article_id: item.article_id,
          requested_quantity: sug,
          supply_mode: item.supply_mode,
        };
      } else {
        delete next[key];
      }
      return next;
    });
    setItemRegistry((current) => ({
      ...current,
      [item.article_id]: {
        ...(current[item.article_id] || {
          article_id: item.article_id,
          description: item.description,
          rubro: item.rubro ?? item.classification_code ?? null,
          classification_code: item.classification_code,
          stock_current: item.stock_current,
          stock_depot: item.stock_depot,
          suggested_quantity: item.suggested_quantity,
          supply_mode: item.supply_mode,
          supplier_code: item.supplier_code,
          unit_measure: item.unit_measure,
          package_units: item.package_units,
          presentation: item.presentation,
          presentation_display: item.presentation_display,
        }),
        requested_quantity: sug,
      },
    }));
  };

  const executeRestoreAllSuggestions = () => {
    const nextRequested: Record<string, number> = {};
    const nextEdited: Record<string, true> = {};
    const nextSelected: Record<string, boolean> = {};
    const nextSelectedItems: Record<
      string,
      {
        article_id: number;
        requested_quantity: number;
        supply_mode: SupplyMode;
      }
    > = {};
    const nextItemRegistry: Record<number, ReplenishmentExportItem> = {
      ...itemRegistry,
    };

    // 1. Process all items registered in memory or loaded from draft
    for (const regItem of Object.values(itemRegistry)) {
      const sug = regItem.suggested_quantity ?? 0;
      const key = requestedKey(branchId, planningDate, regItem.article_id);
      nextRequested[key] = sug;
      nextItemRegistry[regItem.article_id] = {
        ...regItem,
        requested_quantity: sug,
      };

      const mode: SupplyMode =
        regItem.supply_mode === "DIRECT_SUPPLIER"
          ? "DIRECT_SUPPLIER"
          : regItem.supply_mode === "DEPOT"
            ? "DEPOT"
            : "UNDEFINED";

      if (mode === "DIRECT_SUPPLIER") {
        nextSelected[key] = false;
      } else {
        const isEligible = sug > 0;
        nextSelected[key] = isEligible;
        if (isEligible) {
          nextSelectedItems[key] = {
            article_id: regItem.article_id,
            requested_quantity: sug,
            supply_mode: mode,
          };
        }
      }
    }

    // 2. Also process items from the current query view (data.items) to ensure newest calculated suggestions
    if (data?.items) {
      for (const item of data.items) {
        const sug = item.suggested_quantity ?? 0;
        const key = requestedKey(branchId, planningDate, item.article_id);
        nextRequested[key] = sug;
        nextItemRegistry[item.article_id] = {
          ...(nextItemRegistry[item.article_id] || {
            article_id: item.article_id,
            description: item.description,
            rubro: item.rubro ?? item.classification_code ?? null,
            classification_code: item.classification_code,
            stock_current: item.stock_current,
            stock_depot: item.stock_depot,
            suggested_quantity: item.suggested_quantity,
            supply_mode: item.supply_mode,
            supplier_code: item.supplier_code,
            unit_measure: item.unit_measure,
            package_units: item.package_units,
            presentation: item.presentation,
            presentation_display: item.presentation_display,
          }),
          requested_quantity: sug,
        };

        if (item.supply_mode === "DIRECT_SUPPLIER") {
          nextSelected[key] = false;
          delete nextSelectedItems[key];
        } else {
          const isEligible = sug > 0;
          nextSelected[key] = isEligible;
          if (isEligible) {
            nextSelectedItems[key] = {
              article_id: item.article_id,
              requested_quantity: sug,
              supply_mode: item.supply_mode,
            };
          } else {
            delete nextSelectedItems[key];
          }
        }
      }
    }

    // 3. Immediately persist updated draft to localStorage so reloading preserves the restored state
    try {
      localStorage.setItem(
        draftStorageKey(branchId, planningDate),
        JSON.stringify({
          requested: nextRequested,
          edited: nextEdited,
          selected: nextSelected,
          selectedItems: nextSelectedItems,
          itemRegistry: nextItemRegistry,
          savedAt: Date.now(),
        }),
      );
    } catch {
      // Ignore quota errors
    }

    // 4. Update component state synchronously
    setRequested(nextRequested);
    requestedRef.current = nextRequested;
    setEdited(nextEdited);
    setSelected(nextSelected);
    selectedRef.current = nextSelected;
    setSelectedItems(nextSelectedItems);
    setItemRegistry(nextItemRegistry);
    setDraftRestored(false);
    setShowRestoreAllModal(false);

    const count = Object.keys(nextRequested).length;
    setRestoreNotice(
      `Se restauraron todas las cantidades a los valores sugeridos por el sistema (${count} productos actualizados).`,
    );
  };

  const fetchCompleteSelection = async (
    targetSupplier: string | null,
  ): Promise<PreparedSelection> => {
    const params = new URLSearchParams({
      branch_id: branchId,
      planning_date: planningDate,
      complete: "true",
      sort: "RUBRO_ASC",
    });
    if (targetSupplier) params.set("supplier", targetSupplier);

    const response = await fetch(`/api/replenishment/weekly?${params}`);
    const result = await response.json();
    if (!response.ok)
      throw new Error(
        result.message ||
          result.error ||
          "No pudimos cargar el pedido completo.",
      );

    return buildCompleteSelection({
      items: (result.items as Item[]) || [],
      branchId,
      planningDate,
      requestedMap: requested,
      selectedMap: selected,
    });
  };

  const closeExportModal = () => {
    exportPreviewVersion.current += 1;
    setShowExportModal(false);
    setExportPreview(null);
    setExportPreviewLoading(false);
    setExportPreviewError(null);
  };

  const openExportModal = async () => {
    const version = exportPreviewVersion.current + 1;
    exportPreviewVersion.current = version;
    setShowExportModal(true);
    setExportPreview(null);
    setExportPreviewError(null);
    setExportPreviewLoading(true);
    try {
      const prepared = await fetchCompleteSelection(null);
      if (exportPreviewVersion.current !== version) return;
      setExportPreview(prepared);
    } catch (cause) {
      if (exportPreviewVersion.current !== version) return;
      setExportPreviewError(
        (cause as Error).message ||
          "No pudimos calcular el pedido completo para exportar.",
      );
    } finally {
      if (exportPreviewVersion.current === version)
        setExportPreviewLoading(false);
    }
  };

  const closeConfirmModal = () => {
    setShowConfirmModal(false);
    setPreparedConfirmation(null);
    setConfirmToken(null);
  };

  const openConfirmModal = async () => {
    if (!data || preparingSelection) return;
    setPreparingSelection(true);
    try {
      const prepared = await fetchCompleteSelection(supplier || null);
      const items = prepared.selections.filter(
        (item) => item.requested_quantity > 0,
      );
      if (!items.length) {
        alert(
          supplier
            ? `No hay productos seleccionados con cantidad mayor a 0 para el proveedor ${
                supplier === "__SIN_PROVEEDOR__" ? "Sin proveedor" : supplier
              }.`
            : "No hay productos seleccionados con cantidad mayor a 0 para solicitar.",
        );
        return;
      }
      setPreparedConfirmation(prepared);
      setConfirmToken(makeIdempotencyToken(branchId, planningDate));
      setShowConfirmModal(true);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setPreparingSelection(false);
    }
  };

  const executeConfirm = async () => {
    const prepared = preparedConfirmation;
    if (!data || !prepared) return;
    const items = prepared.selections.filter(
      (item) => item.requested_quantity > 0,
    );
    if (!items.length) return;
    setConfirming(true);
    try {
      const response = await fetch("/api/replenishment/weekly/confirm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branch_id: Number(branchId),
          planning_date: planningDate,
          supplier: supplier || undefined,
          items,
          idempotency_token: confirmToken ?? makeIdempotencyToken(branchId, planningDate),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "No pudimos confirmar la solicitud.");
      }
      if (result.created === false) {
        // Reintento idempotente del MISMO intento de confirmación (mismo token):
        // el pedido ya se había registrado, no se agregó nada nuevo.
        const existingId = Number(result.id);
        setExistingOrder({
          id: existingId,
          orderNumber: Number(result.order_number ?? existingId),
          branchId,
          planningDate,
        });
        closeConfirmModal();
        setError(
          `Este pedido ya se había registrado como la solicitud #${result.order_number ?? existingId} (no se duplicó). Podés revisarla con el botón "Solicitud existente".`,
        );
        return;
      }
      const returnedOrderNumber = result.order_number ?? result.id;
      const returnedId = result.id;
      setConfirmedOrder(returnedOrderNumber);
      setConfirmedOrderId(returnedId);
      setExistingOrder({
        id: returnedId,
        orderNumber: returnedOrderNumber,
        branchId,
        planningDate,
      });

      if (!supplier) {
        try {
          localStorage.removeItem(draftStorageKey(branchId, planningDate));
        } catch {}
        setDraftRestored(false);
      } else {
        // Deselección persistente: evita que una preparación posterior del
        // pedido completo re-incluya el proveedor ya confirmado.
        setSelected((prev) => {
          const next = { ...prev };
          for (const it of items) {
            const key = requestedKey(branchId, planningDate, it.article_id);
            next[key] = false;
          }
          selectedRef.current = next;
          return next;
        });
        setSelectedItems((prev) => {
          const next = { ...prev };
          for (const it of items) {
            const key = requestedKey(branchId, planningDate, it.article_id);
            delete next[key];
          }
          return next;
        });
      }

      closeConfirmModal();
      setError(null);
      setAuthError(false);
      // Recargar la proyección: lo recién pedido ya descuenta de la sugerencia (QA-049),
      // así la pantalla muestra las cantidades reales que faltan y re-confirmar sin
      // cambios no genera ítems nuevos.
      setReloadCounter((c) => c + 1);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setConfirming(false);
    }
  };

  const handleExport = async (
    mode: "selected" | "filtered" | "rubro" | "visible" | "all_selected",
  ) => {
    if (!data) return;
    setExporting(true);

    try {
      if (mode === "filtered" || mode === "rubro" || mode === "visible") {
        const currentRubro = rubro;
        let allItems: Item[] = [];

        // If data.total <= data.items.length and on page 1, the currently loaded data already contains all items
        if (data.total <= data.items.length && data.page === 1) {
          allItems = data.items;
        } else {
          // QA-032: lotes de máximo 2 fetches simultáneos para no saturar el servidor.
          const pageSize = 100;
          const totalPages = Math.ceil(data.total / pageSize);
          const pages = Array.from({ length: totalPages }, (_, i) => i + 1);

          const results = await mapWithConcurrency(pages, 2, async (p) => {
            const params = new URLSearchParams({
              branch_id: branchId,
              planning_date: planningDate,
              page: String(p),
              page_size: String(pageSize),
              sort,
            });
            if (filter) params.set("filter", filter);
            if (search) params.set("search", search);
            if (rubro) params.set("rubro", rubro);
            if (supplier) params.set("supplier", supplier);

            const res = await fetch(`/api/replenishment/weekly?${params.toString()}`);
            if (!res.ok)
              throw new Error("Error al consultar productos para exportar");
            const json = await res.json();
            return (json.items as Item[]) || [];
          });

          for (const pageItems of results) {
            allItems.push(...pageItems);
          }
        }

        const exportList = collectRubroExportItems({
          items: allItems,
          branchId,
          planningDate,
          targetRubro: currentRubro || null,
          targetSupplier: supplier || null,
          requestedMap: requested,
          selectedMap: selected,
        });

        if (exportList.length === 0) {
          alert(
            supplier
              ? `No hay productos seleccionados con cantidad mayor a 0 para exportar del proveedor ${
                  supplier === "__SIN_PROVEEDOR__" ? "Sin proveedor" : supplier
                }.`
              : currentRubro
                ? `No hay productos seleccionados con cantidad mayor a 0 para exportar en el rubro ${
                    isSinRubro(currentRubro) ? "Sin rubro" : currentRubro
                  }.`
                : "No hay productos seleccionados con cantidad mayor a 0 para exportar.",
          );
          return;
        }

        const cleanRubro = currentRubro
          ? isSinRubro(currentRubro)
            ? "SIN_RUBRO"
            : currentRubro.replace(/\s+/g, "_")
          : "COMPLETO";
        const cleanSupplier = supplier
          ? supplier === "__SIN_PROVEEDOR__"
            ? "SIN_PROV"
            : `PROV_${supplier}`
          : "";
        const titleSupplier = supplier
          ? supplier === "__SIN_PROVEEDOR__"
            ? " · Sin proveedor"
            : ` · Proveedor ${supplier}`
          : "";
        const cleanBranch = branchName.replace(/\s+/g, "_");

        downloadReplenishmentExcel({
          items: exportList,
          branchLabel: branchName,
          planningDate,
          title: currentRubro
            ? `Pedido a Depósito - ${isSinRubro(currentRubro) ? "Sin rubro" : currentRubro}${titleSupplier}`
            : `Pedido a Depósito Filtrado${titleSupplier}`,
          filename: `REPOSICION_${cleanSupplier ? cleanSupplier + "_" : ""}${cleanRubro}_${cleanBranch}_${planningDate}.xlsx`,
        });
      } else if (mode === "selected" || mode === "all_selected") {
        const isAll = mode === "all_selected" || !supplier;
        const prepared = exportPreview ?? (await fetchCompleteSelection(null));
        const preparedRegistry = { ...itemRegistry, ...prepared.registry };
        const exportSelections = isAll
          ? prepared.selections
          : prepared.selections.filter((selection) =>
              matchesSupplierFilter(
                preparedRegistry[selection.article_id]?.supplier_code,
                supplier,
              ),
            );
        const exportList: ReplenishmentExportItem[] = exportSelections
          .map((sel) => {
            const meta = preparedRegistry[sel.article_id];
            return {
              article_id: sel.article_id,
              description: meta?.description ?? `Artículo ${sel.article_id}`,
              rubro: meta?.rubro ?? meta?.classification_code ?? "Sin rubro",
              classification_code: meta?.classification_code ?? null,
              stock_current: meta?.stock_current ?? 0,
              stock_depot: meta?.stock_depot ?? null,
              suggested_quantity: meta?.suggested_quantity ?? null,
              requested_quantity: sel.requested_quantity,
              supply_mode: sel.supply_mode,
              supplier_code: meta?.supplier_code ?? null,
              unit_measure: meta?.unit_measure ?? "UN",
              package_units: meta?.package_units ?? null,
              presentation: meta?.presentation,
              selected: true,
            };
          })
          .filter((item) =>
            isEligibleForReplenishmentExcel({
              selected: true,
              requestedQuantity: item.requested_quantity,
            }),
          );

        if (exportList.length === 0) {
          alert(
            !isAll
              ? `No hay productos con cantidad solicitada mayor a 0 para el proveedor ${
                  supplier === "__SIN_PROVEEDOR__" ? "Sin proveedor" : supplier
                }.`
              : "No hay productos con cantidad solicitada mayor a 0 para exportar.",
          );
          return;
        }

        const cleanBranch = branchName.replace(/\s+/g, "_");
        const cleanSupplier = supplier
          ? supplier === "__SIN_PROVEEDOR__"
            ? "SIN_PROV"
            : `PROV_${supplier}`
          : "";

        downloadReplenishmentExcel({
          items: exportList,
          branchLabel: branchName,
          planningDate,
          title: !isAll
            ? `Pedido a Depósito - Proveedor ${
                supplier === "__SIN_PROVEEDOR__" ? "Sin proveedor" : supplier
              }`
            : "Pedido a Depósito Completo",
          filename: !isAll
            ? `PEDIDO_${cleanSupplier}_${cleanBranch}_${planningDate}.xlsx`
            : `PEDIDO_COMPLETO_${cleanBranch}_${planningDate}.xlsx`,
        });
      }
      closeExportModal();
    } catch (err) {
      alert("Ocurrió un error al exportar a Excel: " + (err as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const confirmSelections = preparedConfirmation?.selections ?? [];
  const confirmRegistry = preparedConfirmation
    ? { ...itemRegistry, ...preparedConfirmation.registry }
    : itemRegistry;
  const exportPreviewRegistry = exportPreview
    ? { ...itemRegistry, ...exportPreview.registry }
    : itemRegistry;
  const exportAllSelections = exportPreview?.selections ?? [];
  const exportScopedSelections = supplier
    ? exportAllSelections.filter((selection) =>
        matchesSupplierFilter(
          exportPreviewRegistry[selection.article_id]?.supplier_code,
          supplier,
        ),
      )
    : exportAllSelections;
  const exportAllUnits = exportAllSelections.reduce(
    (sum, item) => sum + item.requested_quantity,
    0,
  );
  const exportScopedUnits = exportScopedSelections.reduce(
    (sum, item) => sum + item.requested_quantity,
    0,
  );

  return (
    <main className="orders-shell replenishment-review-shell">
      <header className="orders-topbar">
        <Link className="brand" href="/dashboard">
          <BrandLogo sub="Panel de operación" />
        </Link>
        <OperationsNavigation role="PV" branchId={authorizedBranchId} />
      </header>

      <section className="review-heading">
        <div>
          <Link className="back-link" href="/dashboard">
            Volver al panel central
          </Link>
          <h1>Reposición semanal</h1>
          <p>
            La sugerencia es una referencia; la cantidad solicitada es la
            decisión de quien opera.
          </p>
        </div>
        <div className="review-method">
          <strong>Motor semanal</strong>
          <span>6 semanas completas anteriores</span>
        </div>
      </section>

      {/* Toolbar with Rubro selector & Sort */}
      <section className="review-toolbar" aria-label="Controles de reposición">
        <label>
          <span>Punto de venta</span>
          <select value={branchId} disabled>
            <option value={branchId}>{branchName}</option>
          </select>
        </label>
        <label>
          <span>Planificación</span>
          <input
            type="date"
            value={planningDate}
            onChange={(event) => handlePlanningDateChange(event.target.value)}
          />
        </label>
        <label className="review-search">
          <span>Buscar</span>
          <input
            value={search}
            onChange={(event) => resetPage(setSearch, event.target.value)}
            placeholder="Producto, artículo, proveedor o rubro"
          />
        </label>
        <label>
          <span>Rubro</span>
          <select
            value={rubro}
            onChange={(event) => resetPage(setRubro, event.target.value)}
            aria-label="Filtrar por rubro"
          >
            <option value="">Todos los rubros</option>
            {displayedRubros.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            <option value="__SIN_RUBRO__">Sin rubro</option>
          </select>
        </label>
        <label>
          <span>Proveedor</span>
          <select
            value={supplier}
            onChange={(event) => resetPage(setSupplier, event.target.value)}
            aria-label="Filtrar por proveedor"
          >
            <option value="">Todos los proveedores</option>
            {allSuppliers.map((code) => (
              <option key={code} value={code}>
                Proveedor {code}
              </option>
            ))}
            <option value="__SIN_PROVEEDOR__">Sin proveedor</option>
          </select>
        </label>
        <label>
          <span>Ordenar</span>
          <select
            value={sort}
            onChange={(event) => resetPage(setSort, event.target.value as Sort)}
          >
            <option value="RUBRO_ASC">Rubro (A - Z)</option>
            <option value="SUGGESTED_DESC">Mayor sugerida</option>
            <option value="DEMAND_DESC">Mayor demanda</option>
            <option value="STOCK_ASC">Menor stock PV</option>
            <option value="DEPOT_GAP_DESC">Mayor diferencia depósito</option>
          </select>
        </label>
      </section>

      {/* Quick Filters */}
      <section className="review-summary" aria-label="Resumen operativo">
        {quickFilters.map(([value, label]) => (
          <button
            key={value || "all"}
            className={filter === value ? "is-active" : ""}
            onClick={() => resetPage(setFilter, value)}
          >
            {label}
          </button>
        ))}
      </section>

      {/* Filter and Actions Bar */}
      <section className="review-filter-line">
        <label>
          <span>Filtro detallado</span>
          <select
            value={filter}
            onChange={(event) =>
              resetPage(setFilter, event.target.value as Filter)
            }
          >
            {filters.map(([value, label]) => (
              <option key={value || "all"} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        {loading ? (
          <span style={{ color: "#64748b", display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
            <span style={{ animation: "spin 1s infinite linear", display: "inline-block" }}>⏳</span>
            Cargando productos relevantes...
          </span>
        ) : data ? (
          <span>
            {units.format(data.total)} productos relevantes en{" "}
            {data.location.label}
            {rubro ? ` · Rubro: ${isSinRubro(rubro) ? "Sin rubro" : rubro}` : ""}
            {supplier
              ? ` · Proveedor: ${
                  supplier === "__SIN_PROVEEDOR__"
                    ? "Sin proveedor"
                    : `Proveedor ${supplier}`
                }`
              : ""}
          </span>
        ) : null}

        <div className="review-actions-group">
          {/* Restore All Suggestions Button */}
          <button
            type="button"
            className="order-secondary"
            onClick={() => setShowRestoreAllModal(true)}
            title="Restablecer todas las cantidades solicitadas a los valores sugeridos por el sistema"
            disabled={loading || !data}
          >
            Restaurar sugeridas
          </button>

          {/* Excel Export Button */}
          <button
            type="button"
            className="order-export-btn"
            onClick={() => void openExportModal()}
            title="Exportar productos del pedido a archivo Excel (.xlsx)"
          >
            Exportar a Excel
          </button>

          {/* Excel Import Button */}
          <button
            type="button"
            className="order-export-btn"
            onClick={() => setShowImportExcelModal(true)}
            title="Importar archivo Excel para generar pedido automáticamente"
          >
            Importar pedido desde Excel
          </button>

          {currentExistingOrder && (
            <Link
              className="order-primary"
              href={`/orders/${currentExistingOrder.id}`}
            >
              Solicitud existente #{currentExistingOrder.orderNumber}
            </Link>
          )}

          <button
            className="order-primary"
            disabled={!data || confirming || preparingSelection}
            onClick={() => void openConfirmModal()}
            title="Revisar el pedido y confirmarlo. Se puede pedir más de una vez en la misma semana si hace falta."
          >
            {preparingSelection
              ? "Preparando pedido completo..."
              : confirming
                ? "Confirmando..."
                : "Revisar y confirmar pedido"}
          </button>
        </div>
      </section>

      {/* Restored Suggestions Feedback Notification */}
      {restoreNotice && (
        <section
          className="replenishment-draft-notice"
          style={{
            background: "#ecfdf5",
            borderColor: "#a7f3d0",
            color: "#065f46",
          }}
        >
          <div>
            <strong style={{ color: "#047857" }}>✓ Sugerencias restauradas:</strong>{" "}
            {restoreNotice}
          </div>
          <button
            type="button"
            className="order-text-button"
            style={{ color: "#047857" }}
            onClick={() => setRestoreNotice(null)}
          >
            Cerrar
          </button>
        </section>
      )}

      {/* Restored Draft Notice */}
      {draftRestored && (
        <section className="replenishment-draft-notice">
          <div>
            <strong>💾 Borrador recuperado:</strong> Se restauraron las
            cantidades ingresadas previamente ({globalSelections.length}{" "}
            productos,{" "}
            {units.format(
              globalSelections.reduce(
                (sum, item) => sum + item.requested_quantity,
                0,
              ),
            )}{" "}
            unidades).
          </div>
          <button
            type="button"
            className="order-text-button"
            onClick={() => setShowRestoreAllModal(true)}
          >
            Restaurar todas las sugeridas
          </button>
        </section>
      )}

      {/* Global Order Summary Banner */}
      {!loading && data && (
        <section className="replenishment-note">
          <strong>
            {activeOrderSelections.length} productos {supplier ? `de ${supplier === "__SIN_PROVEEDOR__" ? "Sin proveedor" : `Proveedor ${supplier}`}` : "para depósito (Pedido general)"} ·{" "}
            {units.format(
              activeOrderSelections.reduce(
                (sum, item) => sum + item.requested_quantity,
                0,
              ),
            )}{" "}
            unidades solicitadas
          </strong>
          <span>
            {globalEditedCount
              ? `${globalEditedCount} cantidades modificadas manualmente. `
              : ""}
            {supplier
              ? `Pedido específico restringido a ${
                  supplier === "__SIN_PROVEEDOR__"
                    ? "artículos sin proveedor"
                    : `Proveedor ${supplier}`
                }.`
              : `El cálculo combina demanda de ${data?.coverage_days ?? 20} días y Stock base por sucursal, descontando stock actual.`}
            {supplier && globalSelections.length > activeOrderSelections.length && (
              <span style={{ display: "block", marginTop: "0.25rem", color: "#64748b" }}>
                (Tenés {globalSelections.length - activeOrderSelections.length} productos de otros proveedores en tu borrador que no se incluirán en este pedido)
              </span>
            )}
          </span>
        </section>
      )}

      {confirmedOrder && (
        <section className="replenishment-note">
          <strong>Solicitud enviada al depósito · #{confirmedOrder}</strong>
          <Link className="order-link" href={`/orders/${confirmedOrderId || confirmedOrder}`}>
            Ver solicitud
          </Link>
        </section>
      )}

      {/* Resilient Error & Authentication Alert Banners */}
      {authError ? (
        <section className="auth-alert-banner">
          <div className="auth-alert-message">
            <strong>⚠️ Tu sesión ha expirado o requiere autenticación</strong>
            <span>
              Tus modificaciones ({globalSelections.length} productos,{" "}
              {units.format(
                globalSelections.reduce(
                  (sum, item) => sum + item.requested_quantity,
                  0,
                ),
              )}{" "}
              unidades solicitadas) están guardadas de forma segura en este
              navegador.
            </span>
          </div>
          <div className="auth-alert-actions">
            <a
              className="order-primary"
              href="/login?returnTo=/replenishment"
              target="_blank"
              rel="noopener noreferrer"
            >
              Iniciar sesión en otra pestaña
            </a>
            <button
              type="button"
              className="order-secondary"
              onClick={() => setReloadCounter((c) => c + 1)}
            >
              Reintentar conexión
            </button>
            <button
              type="button"
              className="order-export-btn"
              onClick={() => handleExport("selected")}
            >
              📥 Exportar pedido a Excel ahora
            </button>
          </div>
        </section>
      ) : error ? (
        <section className="auth-alert-banner" style={{ borderLeftColor: "#e11d48", background: "#fff1f2", color: "#9f1239" }}>
          <div className="auth-alert-message">
            <strong style={{ color: "#be123c" }}>No pudimos cargar los datos</strong>
            <span>{error}</span>
          </div>
          <div className="auth-alert-actions">
            <button
              type="button"
              className="order-secondary"
              onClick={() => setReloadCounter((c) => c + 1)}
            >
              Reintentar
            </button>
          </div>
        </section>
      ) : null}

      {/* Main Table / Skeletons */}
      {loading && !data ? (
        <div className="orders-loading">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : data ? (
        <section className="review-table-panel" style={{ position: "relative" }}>
          {loading && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(255, 255, 255, 0.75)",
                backdropFilter: "blur(2px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 10,
                borderRadius: "12px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.6rem",
                  fontWeight: 600,
                  color: "#0f172a",
                  background: "#ffffff",
                  padding: "0.85rem 1.4rem",
                  borderRadius: "8px",
                  boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
                  border: "1px solid #e2e8f0",
                }}
              >
                <span style={{ fontSize: "1.2rem", animation: "spin 1s infinite linear", display: "inline-block" }}>⏳</span>
                <span>Actualizando catálogo según proveedor y filtros...</span>
              </div>
            </div>
          )}
          <div className="review-table-wrap">
            <table className="review-table">
              <thead>
                <tr>
                  <th>Incluir</th>
                  <th>Producto</th>
                  <th>Presentación</th>
                  <th>Rubro</th>
                  <th>Clasificación</th>
                  <th>Stock {branchName === "Centro" ? "Central" : branchName}</th>
                  <th>Demanda semanal</th>
                  <th>Objetivo ({data?.coverage_days ?? 20}d)</th>
                  <th>Sugerida</th>
                  <th>Solicitada</th>
                  <th>Stock depósito</th>
                  <th>Estado depósito</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => {
                  const key = requestedKey(
                    branchId,
                    planningDate,
                    item.article_id,
                  );
                  const isEdited = Boolean(edited[key]);
                  const requestedValue = valueFor(item);
                  const depotShort =
                    item.suggested_quantity !== null &&
                    item.stock_depot !== null &&
                    item.suggested_quantity > item.stock_depot;
                  const isBulto = Boolean(item.package_units && item.package_units > 1);
                  const isNegativeStock = item.stock_current < 0;
                  return (
                    <tr
                      key={item.article_id}
                      className={isNegativeStock ? "has-negative-stock" : ""}
                    >
                      <td data-label="Incluir">
                        <input
                          type="checkbox"
                          disabled={item.supply_mode === "DIRECT_SUPPLIER"}
                          checked={selectedFor(item)}
                          onChange={(event) =>
                            toggleSelection(item, event.target.checked)
                          }
                        />
                      </td>
                      <td data-label="Producto" className="review-product">
                        <strong>
                          {item.description || `Artículo ${item.article_id}`}
                        </strong>
                        <small>
                          #{item.article_id} · Prov. {item.supplier_code || "-"}{" "}
                          · {item.unit_measure || "sin unidad"}
                        </small>
                        <div style={{ marginTop: "4px" }}>
                          <span
                            className={`presentation-badge ${
                              isBulto ? "bulto" : "unidad"
                            }`}
                          >
                            📦 {item.presentation_display || "Unidad"}
                          </span>
                          {item.history_cutoff_date && (
                            <span className="cutoff-inline-badge">
                              Historial desde {item.history_cutoff_date}
                            </span>
                          )}
                        </div>
                        {isNegativeStock && (
                          <div
                            className="negative-stock-alert"
                            role="alert"
                            data-testid={`negative-stock-alert-${item.article_id}`}
                          >
                            <span className="negative-stock-alert-icon">⚠️</span>
                            <span>
                              Stock negativo: revisá la cantidad real antes de
                              definir el pedido
                            </span>
                          </div>
                        )}
                      </td>
                      <td data-label="Presentación">
                        <span
                          className={`presentation-badge ${
                            isBulto ? "bulto" : "unidad"
                          }`}
                        >
                          {item.presentation_display || "Unidad"}
                        </span>
                      </td>
                      <td data-label="Rubro">
                        <span className="rubro-tag">
                          {item.rubro || "Sin rubro"}
                        </span>
                      </td>
                      <td data-label="Clasificación">
                        <code>{item.classification_code || "-"}</code>
                      </td>
                      <td
                        data-label="Stock PV"
                        className={
                          isNegativeStock
                            ? "negative-number negative-stock-cell"
                            : ""
                        }
                      >
                        {units.format(item.stock_current)}
                        {item.pending_order_quantity !== undefined &&
                          item.pending_order_quantity > 0 && (
                            <small
                              className="pending-order-note"
                              title="Ya viene en camino de pedidos confirmados y descuenta de la cantidad sugerida"
                            >
                              + {units.format(item.pending_order_quantity)} en pedido
                            </small>
                          )}
                        {isNegativeStock && (
                          <small
                            className="negative-stock-pill"
                            title="Stock registrado menor a 0"
                          >
                            Negativo
                          </small>
                        )}
                      </td>
                      <td data-label="Demanda semanal">
                        {item.weekly_demand === null
                          ? "-"
                          : units.format(item.weekly_demand)}
                      </td>
                      <td data-label={`Objetivo (${data?.coverage_days ?? 20}d)`}>
                        {item.target_stock === null
                          ? "-"
                          : units.format(item.target_stock)}
                        {item.base_stock !== null &&
                          item.base_stock !== undefined && (
                            <small className="base-stock-inline-note">
                              Base mín.: {units.format(item.base_stock)}
                            </small>
                          )}
                      </td>
                      <td data-label="Sugerida" className="review-suggested">
                        {item.suggested_quantity === null ? (
                          isNegativeStock ? (
                            <span
                              className="suggested-review-tag"
                              title="Stock negativo: definir manualmente"
                            >
                              Revisión manual
                            </span>
                          ) : (
                            "-"
                          )
                        ) : (
                          units.format(item.suggested_quantity)
                        )}
                      </td>
                      <td data-label="Solicitada">
                        <div className="requested-control">
                          <input
                            className={
                              isEdited
                                ? "quantity-input is-edited"
                                : "quantity-input"
                            }
                            type="number"
                            min="0"
                            step="any"
                            value={requestedValue}
                            aria-label={`Solicitada para ${item.description || item.article_id}`}
                            onChange={(event) => {
                              const next = Number(event.target.value);
                              if (Number.isFinite(next) && next >= 0)
                                setQuantity(item, next);
                            }}
                          />
                          {isEdited ? (
                            <button onClick={() => restore(item)}>
                              Restaurar sugerida
                            </button>
                          ) : (
                            <small>Operador</small>
                          )}
                        </div>
                      </td>
                      <td
                        data-label="Stock depósito"
                        className={
                          item.stock_depot !== null && item.stock_depot < 0
                            ? "negative-number"
                            : ""
                        }
                      >
                        {item.stock_depot === null
                          ? "-"
                          : `${units.format(item.stock_depot)} u.`}
                        {(item.depot_committed_quantity ?? 0) > 0 && (
                          <small
                            className="depot-committed-note"
                            title="Unidades comprometidas por pedidos confirmados, en preparación o despachados de la otra sucursal. El despacho no descuenta automáticamente el saldo registrado del depósito."
                          >
                            {units.format(item.depot_committed_quantity ?? 0)} u. comprometidas
                          </small>
                        )}
                        {depotShort && (
                          <small className="depot-warning">
                            Stock depósito menor a sugerencia
                          </small>
                        )}
                      </td>
                      <td data-label="Estado depósito">
                        <span
                          className={`depot-state ${item.depot_stock_state.toLowerCase()}`}
                        >
                          {depotLabel[item.depot_stock_state]}
                        </span>
                      </td>
                      <td data-label="Estado">
                        <span
                          className={`suggestion-status ${item.status.toLowerCase()}`}
                        >
                          {statusLabel[item.status]}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="orders-pagination">
            <span>
              Tus cambios se guardan automáticamente en este navegador hasta confirmar.
            </span>
            <div className="pagination-controls">
              <button
                disabled={page === 1}
                onClick={() => {
                  setLoading(true);
                  setPage(page - 1);
                }}
              >
                Anterior
              </button>
              <span>Página {page}</span>
              <button
                disabled={page * data.page_size >= data.total}
                onClick={() => {
                  setLoading(true);
                  setPage(page + 1);
                }}
              >
                Siguiente
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Export to Excel Modal */}
      {showExportModal && (
        <div
          className="export-modal-backdrop"
          onClick={() => !exporting && closeExportModal()}
        >
          <div
            className="export-modal-card"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-modal-title"
          >
            <div className="export-modal-header">
              <h3 id="export-modal-title">📥 Exportar Pedido a Excel</h3>
              <p>
                Seleccioná qué conjunto de productos querés exportar al archivo
                .xlsx:
              </p>
            </div>
            {exportPreviewLoading && (
              <p style={{ margin: "0 0 0.75rem", color: "#64748b", fontSize: "0.86rem" }}>
                Calculando el pedido completo para que los totales coincidan con el archivo...
              </p>
            )}
            {exportPreviewError && (
              <p style={{ margin: "0 0 0.75rem", color: "#b91c1c", fontSize: "0.86rem" }}>
                {exportPreviewError} Cerrá y volvé a abrir el exportador para reintentar.
              </p>
            )}
            <div className="export-modal-options">
              {supplier ? (
                <>
                  <button
                    type="button"
                    className="export-option-btn"
                    disabled={exporting || exportPreviewLoading || !exportPreview}
                    onClick={() => void handleExport("selected")}
                  >
                    <strong>
                      {exporting
                        ? "⏳ Exportando pedido del proveedor..."
                        : `1. Exportar pedido de Proveedor ${
                            supplier === "__SIN_PROVEEDOR__"
                              ? "Sin proveedor"
                              : supplier
                          } (Recomendado)`}
                    </strong>
                    <span>
                      Incluye los{" "}
                      <strong>{exportScopedSelections.length} productos</strong>{" "}
                      de este proveedor marcados para depósito (
                      {units.format(exportScopedUnits)} unidades totales).
                    </span>
                  </button>

                  <button
                    type="button"
                    className="export-option-btn"
                    disabled={exporting}
                    onClick={() => void handleExport("filtered")}
                  >
                    <strong>
                      {exporting
                        ? "⏳ Exportando productos filtrados (todas las páginas)..."
                        : "2. Exportar productos filtrados de esta vista"}
                    </strong>
                    <span>
                      Recorre hasta{" "}
                      <strong>
                        {data ? units.format(data.total) : 0} artículos
                      </strong>{" "}
                      de esta vista filtrada (Proveedor:{" "}
                      {supplier === "__SIN_PROVEEDOR__"
                        ? "Sin proveedor"
                        : supplier}
                      {rubro
                        ? `, Rubro: ${isSinRubro(rubro) ? "Sin rubro" : rubro}`
                        : ""}
                      ); el archivo incluye solo los seleccionados con cantidad
                      mayor a 0, respetando tus cantidades solicitadas.
                    </span>
                  </button>

                  <button
                    type="button"
                    className="export-option-btn"
                    disabled={exporting || exportPreviewLoading || !exportPreview}
                    onClick={() => void handleExport("all_selected")}
                  >
                    <strong>
                      {exporting
                        ? "⏳ Exportando pedido general completo..."
                        : "3. Exportar pedido general completo (Todos los proveedores)"}
                    </strong>
                    <span>
                      Incluye todos los{" "}
                      <strong>{exportAllSelections.length} productos</strong>{" "}
                      del pedido completo calculado (
                      {units.format(exportAllUnits)} unidades totales de todos los proveedores).
                    </span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="export-option-btn"
                    disabled={exporting || exportPreviewLoading || !exportPreview}
                    onClick={() => void handleExport("selected")}
                  >
                    <strong>
                      {exporting
                        ? "⏳ Exportando pedido completo..."
                        : "1. Exportar pedido completo (Recomendado)"}
                    </strong>
                    <span>
                      Incluye todos los{" "}
                      <strong>{exportAllSelections.length} productos</strong>{" "}
                      del pedido completo calculado (
                      {units.format(exportAllUnits)} unidades totales), sin
                      importar el rubro o página actual.
                    </span>
                  </button>

                  <button
                    type="button"
                    className="export-option-btn"
                    disabled={exporting}
                    onClick={() => void handleExport("filtered")}
                  >
                    <strong>
                      {exporting
                        ? "⏳ Exportando productos filtrados (todas las páginas)..."
                        : "2. Exportar productos filtrados de esta vista"}
                    </strong>
                    <span>
                      Recorre hasta{" "}
                      <strong>
                        {data ? units.format(data.total) : 0} artículos
                      </strong>{" "}
                      de esta vista filtrada
                      {rubro
                        ? ` (Rubro: ${isSinRubro(rubro) ? "Sin rubro" : rubro})`
                        : ""}
                      ; el archivo incluye solo los seleccionados con cantidad
                      mayor a 0, respetando tus cantidades y excluyendo los destildados.
                    </span>
                  </button>
                </>
              )}
            </div>
            <div className="export-modal-footer">
              <button
                type="button"
                className="order-secondary"
                disabled={exporting}
                onClick={closeExportModal}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Pre-Confirmation Review Modal */}
      {showConfirmModal && (
        <div
          className="export-modal-backdrop"
          onClick={() => !confirming && closeConfirmModal()}
        >
          <div
            className="confirm-review-modal-card"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-modal-title"
          >
            <div className="confirm-modal-header">
              <h2 id="confirm-modal-title">
                📋 Revisar pedido{" "}
                {supplier
                  ? `(Proveedor ${
                      supplier === "__SIN_PROVEEDOR__"
                        ? "Sin proveedor"
                        : supplier
                    })`
                  : "general"}{" "}
                antes de confirmar
              </h2>
              <p>
                {branchName} · Planificación {planningDate}
                {supplier && (
                  <span
                    style={{
                      display: "inline-block",
                      marginLeft: "0.5rem",
                      background: "#f0fdf4",
                      color: "#166534",
                      padding: "0.15rem 0.5rem",
                      borderRadius: "4px",
                      fontWeight: 600,
                      fontSize: "0.82rem",
                    }}
                  >
                    Alcance: Proveedor{" "}
                    {supplier === "__SIN_PROVEEDOR__"
                      ? "Sin proveedor"
                      : supplier}
                  </span>
                )}
              </p>
            </div>

            <div className="confirm-modal-summary-pills">
              <div className="confirm-pill">
                <span>Productos a solicitar</span>
                <strong>
                  {
                    confirmSelections.filter((s) => s.requested_quantity > 0)
                      .length
                  }
                </strong>
              </div>
              <div className="confirm-pill">
                <span>Unidades totales</span>
                <strong>
                  {units.format(
                    confirmSelections.reduce(
                      (sum, item) => sum + item.requested_quantity,
                      0,
                    ),
                  )}{" "}
                  u.
                </strong>
              </div>
              {supplier && (
                <div
                  className="confirm-pill"
                  style={{ background: "#f0fdf4", borderColor: "#bbf7d0" }}
                >
                  <span>Proveedor</span>
                  <strong style={{ color: "#166534" }}>
                    {supplier === "__SIN_PROVEEDOR__"
                      ? "Sin proveedor"
                      : `Proveedor ${supplier}`}
                  </strong>
                </div>
              )}
              <div className="confirm-pill-info">
                <span>ℹ️ Unidades y bultos</span>
                <p>
                  Las cantidades se registran en{" "}
                  <strong>unidades individuales</strong>. A continuación podés
                  verificar la presentación comercial de cada artículo (Bulto o
                  Unidad) y el stock disponible en el depósito.
                </p>
              </div>
            </div>

            <div className="confirm-modal-table-wrap">
              <table className="confirm-modal-table">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th>Rubro</th>
                    <th>Presentación</th>
                    <th>Stock Depósito</th>
                    <th>Cantidad solicitada</th>
                  </tr>
                </thead>
                <tbody>
                  {confirmSelections
                    .filter((sel) => sel.requested_quantity > 0)
                    .map((sel) => {
                      const meta = confirmRegistry[sel.article_id];
                      const isBulto = Boolean(
                        meta?.package_units && meta.package_units > 1,
                      );
                      const isShort =
                        meta?.stock_depot !== null &&
                        meta?.stock_depot !== undefined &&
                        sel.requested_quantity > meta.stock_depot;
                      return (
                        <tr key={sel.article_id}>
                          <td>
                            <strong>
                              {meta?.description ||
                                `Artículo #${sel.article_id}`}
                            </strong>
                            <small>
                              #{sel.article_id}
                              {meta?.supplier_code
                                ? ` · Prov. ${meta.supplier_code}`
                                : ""}
                            </small>
                          </td>
                          <td>
                            <span className="rubro-tag">
                              {meta?.rubro || "Sin rubro"}
                            </span>
                          </td>
                          <td>
                            <span
                              className={`presentation-badge ${
                                isBulto ? "bulto" : "unidad"
                              }`}
                            >
                              📦 {meta?.presentation_display || "Unidad"}
                            </span>
                          </td>
                          <td className={isShort ? "negative-number" : ""}>
                            {meta?.stock_depot !== null &&
                            meta?.stock_depot !== undefined
                              ? `${units.format(meta.stock_depot)} u.`
                              : "-"}
                            {isShort && (
                              <small className="depot-warning">
                                Solicitada &gt; Depósito
                              </small>
                            )}
                          </td>
                          <td className="confirm-qty-cell">
                            <strong>
                              {units.format(sel.requested_quantity)}
                            </strong>{" "}
                            u.
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div className="confirm-modal-footer">
              <button
                type="button"
                className="order-secondary"
                disabled={confirming}
                onClick={closeConfirmModal}
              >
                ← Volver a modificar cantidades
              </button>
              <button
                type="button"
                className="order-primary"
                disabled={confirming}
                onClick={() => void executeConfirm()}
              >
                {confirming
                  ? "Confirmando solicitud..."
                  : supplier
                    ? `✓ Confirmar pedido de Proveedor ${
                        supplier === "__SIN_PROVEEDOR__"
                          ? "Sin proveedor"
                          : supplier
                      }`
                    : "✓ Confirmar y enviar pedido general"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore All Suggestions Confirmation Modal */}
      {showRestoreAllModal && (
        <div
          className="export-modal-backdrop"
          onClick={() => setShowRestoreAllModal(false)}
        >
          <div
            className="export-modal-card"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="restore-modal-title"
          >
            <div className="export-modal-header">
              <h3 id="restore-modal-title">🔄 Restaurar todas las sugeridas</h3>
              <p>
                ¿Deseás restablecer las cantidades solicitadas de todos los productos?
              </p>
            </div>
            <div
              style={{
                display: "grid",
                gap: "0.5rem",
                color: "#334155",
                fontSize: "0.88rem",
                lineHeight: 1.5,
              }}
            >
              <p style={{ margin: 0 }}>
                • Para cada producto, se establecerá <strong>Solicitada = Sugerida</strong> con el valor calculado por el sistema.
              </p>
              <p style={{ margin: 0 }}>
                • Se reemplazarán las cantidades que hayas modificado manualmente.
              </p>
              <p style={{ margin: 0 }}>
                • Se actualizará el borrador guardado en este navegador para que persista al recargar.
              </p>
              <p style={{ margin: 0, color: "#64748b", fontSize: "0.82rem" }}>
                ℹ️ Esta acción no crea ni confirma pedidos ni modifica el inventario.
              </p>
            </div>
            <div
              className="export-modal-footer"
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "0.75rem",
                marginTop: "1.25rem",
              }}
            >
              <button
                type="button"
                className="order-secondary"
                onClick={() => setShowRestoreAllModal(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="order-primary"
                onClick={executeRestoreAllSuggestions}
              >
                Restaurar sugeridas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Excel Import Modal */}
      <ExcelImportModal
        isOpen={showImportExcelModal}
        onClose={() => setShowImportExcelModal(false)}
        branchId={Number(branchId)}
        planningDate={planningDate}
        selectedSupplier={supplier || undefined}
        onOrderCreated={(orderId, orderNumber) => {
          setConfirmedOrder(orderNumber);
          setConfirmedOrderId(orderId);
          setExistingOrder({
            id: orderId,
            orderNumber,
            branchId,
            planningDate,
          });
        }}
      />
    </main>
  );
}
