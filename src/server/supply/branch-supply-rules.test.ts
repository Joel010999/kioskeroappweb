import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { depotArticleIds } from "./branch-supply-rules";

describe("branch supply rules", () => {
  it("includes only DEPOT items in an internal replenishment", () => {
    const items = [{ article_id: 10 }, { article_id: 20 }, { article_id: 30 }];
    const modes = new Map([[10, "DEPOT" as const], [20, "DIRECT_SUPPLIER" as const], [30, "UNDEFINED" as const]]);
    expect(depotArticleIds(items, modes)).toEqual([{ article_id: 10 }, { article_id: 30 }]);
  });

  it("allows the same article to have a different route in each point of sale", () => {
    const pv1 = new Map([[10, "DEPOT" as const]]);
    const pv2 = new Map([[10, "DIRECT_SUPPLIER" as const]]);
    expect(depotArticleIds([{ article_id: 10 }], pv1)).toHaveLength(1);
    expect(depotArticleIds([{ article_id: 10 }], pv2)).toHaveLength(0);
  });

  it("does not create an internal selection when no article is routed through the depot", () => {
    const modes = new Map([[10, "DIRECT_SUPPLIER" as const], [20, "UNDEFINED" as const]]);
    expect(depotArticleIds([{ article_id: 10 }, { article_id: 20 }], modes)).toEqual([{ article_id: 20 }]);
  });
});

describe("QA-032 rules listing includes catalog products without a rule", () => {
  const source = readFileSync(path.join(process.cwd(), "src/server/supply/rules-repository.ts"), "utf8").replaceAll("\r\n", "\n");

  it("LEFT JOINs the rules table so every present product appears", () => {
    expect(source.match(/(?<!LEFT )JOIN branch_product_supply_rules/)).toBeNull();
    expect(source.match(/LEFT JOIN branch_product_supply_rules r ON/g)).toHaveLength(3);
  });

  it("reports products without a rule as UNDEFINED and unreviewed", () => {
    expect(source).toContain("COALESCE(r.supply_mode,'UNDEFINED') AS supply_mode");
    expect(source).toContain("COALESCE(r.updated_at > r.created_at,false) AS reviewed");
    expect(source).toContain("NOT COALESCE(r.updated_at > r.created_at,false)");
  });

  it("derives mode counts from the catalog so UNDEFINED counts rule-less products", () => {
    expect(source).toContain("FROM products_raw p\n     LEFT JOIN branch_product_supply_rules");
  });
});

