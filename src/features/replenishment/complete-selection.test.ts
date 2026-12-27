import { describe, expect, it } from "vitest";
import {
  buildCompleteSelection,
  type CompleteSelectionSourceItem,
} from "./complete-selection";

const branchId = "2";
const planningDate = "2026-09-12";
const key = (articleId: number) => `${branchId}:${planningDate}:${articleId}`;

function makeItem(
  articleId: number,
  overrides: Partial<CompleteSelectionSourceItem> = {},
): CompleteSelectionSourceItem {
  return {
    article_id: articleId,
    description: `Artículo ${articleId}`,
    rubro: "ALMACEN",
    classification_code: "ALM",
    stock_current: 1,
    stock_depot: 20,
    suggested_quantity: 5,
    requested_quantity: 5,
    supply_mode: "DEPOT",
    supplier_code: "50350",
    unit_measure: "UN",
    ...overrides,
  };
}

function build(
  items: CompleteSelectionSourceItem[],
  requestedMap: Record<string, number> = {},
  selectedMap: Record<string, boolean> = {},
) {
  return buildCompleteSelection({
    items,
    branchId,
    planningDate,
    requestedMap,
    selectedMap,
  });
}

describe("buildCompleteSelection", () => {
  it("selects every eligible row in the complete dataset, not only visited pages", () => {
    const items = Array.from({ length: 125 }, (_, index) =>
      makeItem(index + 1),
    );
    const requestedMap: Record<string, number> = {};
    const selectedMap: Record<string, boolean> = {};
    // Only the first 50 articles were "visited" and have explicit map entries.
    for (let articleId = 1; articleId <= 50; articleId += 1) {
      requestedMap[key(articleId)] = 5;
      selectedMap[key(articleId)] = true;
    }

    const result = build(items, requestedMap, selectedMap);

    expect(result.selections).toHaveLength(125);
    expect(Object.keys(result.registry)).toHaveLength(125);
    expect(
      result.selections.every(
        (selection) => selection.requested_quantity === 5,
      ),
    ).toBe(true);
  });

  it("uses the edited quantity from requestedMap for the selection and registry", () => {
    const result = build([makeItem(1, { requested_quantity: 3 })], {
      [key(1)]: 9,
    });

    expect(result.selections).toEqual([
      { article_id: 1, requested_quantity: 9, supply_mode: "DEPOT" },
    ]);
    expect(result.registry[1]?.requested_quantity).toBe(9);
  });

  it("excludes an explicitly unchecked row but keeps its registry metadata", () => {
    const result = build([makeItem(1)], {}, { [key(1)]: false });

    expect(result.selections).toHaveLength(0);
    expect(result.registry[1]?.article_id).toBe(1);
    expect(result.registry[1]?.description).toBe("Artículo 1");
  });

  it("always excludes DIRECT_SUPPLIER rows", () => {
    const result = build(
      [makeItem(1, { supply_mode: "DIRECT_SUPPLIER" })],
      {},
      { [key(1)]: true },
    );

    expect(result.selections).toHaveLength(0);
    expect(result.registry[1]?.supply_mode).toBe("DIRECT_SUPPLIER");
  });

  it("omits rows whose effective quantity is zero or negative", () => {
    const result = build([
      makeItem(1, { requested_quantity: 0 }),
      makeItem(2, { suggested_quantity: 0, requested_quantity: 0 }),
    ]);

    expect(result.selections).toHaveLength(0);
    expect(Object.keys(result.registry)).toHaveLength(2);
  });

  it("includes a row originally at zero when requestedMap makes it positive", () => {
    const result = build([makeItem(1, { requested_quantity: 0 })], {
      [key(1)]: 7,
    });

    expect(result.selections).toEqual([
      { article_id: 1, requested_quantity: 7, supply_mode: "DEPOT" },
    ]);
    expect(result.registry[1]?.requested_quantity).toBe(7);
  });

  it("selects UNDEFINED rows by default when their quantity is positive", () => {
    const result = build([makeItem(1, { supply_mode: "UNDEFINED" })]);

    expect(result.selections).toEqual([
      { article_id: 1, requested_quantity: 5, supply_mode: "UNDEFINED" },
    ]);
  });
});
