import type { ReplenishmentExportItem } from "@/features/excel/order-export";

export type CompleteSelectionSourceItem = ReplenishmentExportItem & {
  requested_quantity: number;
  supply_mode: "DEPOT" | "DIRECT_SUPPLIER" | "UNDEFINED";
};

export type CompleteSelectionItem = {
  article_id: number;
  requested_quantity: number;
  supply_mode: "DEPOT" | "UNDEFINED";
};

export function buildCompleteSelection(input: {
  items: CompleteSelectionSourceItem[];
  branchId: string;
  planningDate: string;
  requestedMap: Record<string, number>;
  selectedMap: Record<string, boolean>;
}): {
  selections: CompleteSelectionItem[];
  registry: Record<number, ReplenishmentExportItem>;
} {
  const { items, branchId, planningDate, requestedMap, selectedMap } = input;
  const selections: CompleteSelectionItem[] = [];
  const registry: Record<number, ReplenishmentExportItem> = {};

  for (const item of items) {
    const key = `${branchId}:${planningDate}:${item.article_id}`;
    const effectiveQuantity =
      requestedMap[key] !== undefined
        ? requestedMap[key]
        : item.requested_quantity;

    registry[item.article_id] = {
      ...item,
      requested_quantity: effectiveQuantity,
    };

    if (item.supply_mode === "DIRECT_SUPPLIER") continue;
    if (effectiveQuantity <= 0) continue;
    if (selectedMap[key] === false) continue;

    selections.push({
      article_id: item.article_id,
      requested_quantity: effectiveQuantity,
      supply_mode: item.supply_mode,
    });
  }

  return { selections, registry };
}
