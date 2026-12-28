import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { resolvePeriodFromText } from "@/server/whatsapp/router";
import { planningWeekdayName } from "@/server/analytics/explain-replenishment";

const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");
const dashboardSource = read("src/features/dashboard/dashboard-client.tsx");
const globalsCss = read("src/app/globals.css");
const explainSource = read("src/server/analytics/explain-replenishment.ts");

describe("QA-048 named month ranges", () => {
  it("computes February's last day per year (leap-aware)", () => {
    const leap = resolvePeriodFromText("febrero 2028", new Date("2026-06-01T12:00:00Z"));
    expect(leap.period?.to).toBe("2028-02-29");
    const common = resolvePeriodFromText("febrero 2026", new Date("2026-06-01T12:00:00Z"));
    expect(common.period?.to).toBe("2026-02-28");
  });
});

describe("QA-048 planning weekday is derived, not hardcoded", () => {
  it("names the weekday in es-AR for any planning date", () => {
    expect(planningWeekdayName("2026-12-26")).toBe("sábado");
    expect(planningWeekdayName("2026-12-21")).toBe("lunes");
    expect(planningWeekdayName("2026-12-25")).toBe("viernes");
  });
  it("no longer hardcodes sábado in the explanation copy", () => {
    expect(explainSource).not.toMatch(/sábado/i);
    expect(explainSource).toContain("planningWeekdayName");
  });
});

describe("QA-041 attention buttons filter stock by first article", () => {
  it("reviewStock searches the article id, resets page and scrolls", () => {
    expect(dashboardSource).toContain("setStockSearch(typeof articleId === \"number\" ? String(articleId) : \"\")");
    expect(dashboardSource).toContain("document.getElementById(\"stock\")?.scrollIntoView");
  });
  it("passes the first item article_id and disables empty signals", () => {
    expect(dashboardSource).toContain("onReviewStock(signal.items[0]?.article_id)");
    expect(dashboardSource).toContain("disabled={signal.items.length === 0}");
    expect(dashboardSource).toContain("Revisar primer producto");
    expect(dashboardSource).toContain("Sin productos para revisar");
  });
});

describe("QA-041 depo selector is data-driven", () => {
  it("renders available_depos options without hardcoded depot", () => {
    expect(dashboardSource).toContain("available_depos");
    expect(dashboardSource).not.toContain('<option value="2">');
  });
  it("StockResponse types available_depos", () => {
    expect(read("src/features/dashboard/types.ts")).toContain("available_depos: number[]");
  });
});

describe("QA-041 touch targets reach 44px on audited controls", () => {
  it.each([
    ".base-stock-branch-btn",
    ".base-stock-save-btn",
    ".base-stock-link-btn",
    ".pagination-controls button { min-height:44px; min-width:44px",
    ".supply-filter-group .review-summary button { min-height:44px",
    ".supply-mode-select { min-height:44px",
    ".supply-mark-reviewed { margin-left:.45rem; min-height:44px",
    ".topbar nav a,.orders-topbar nav a { min-height:44px",
    ".dashboard-operation-nav a { display:inline-flex; align-items:center; min-height:44px",
  ])("globals.css sets %s", (selector) => {
    expect(globalsCss).toContain(selector);
  });
});

describe("QA-024 supply filter chips wrap instead of overflowing", () => {
  it("review-summary inside supply filters wraps and can shrink", () => {
    expect(globalsCss).toContain(".supply-filter-group .review-summary { padding:0; flex:1 1 0%; min-width:0; flex-wrap:wrap; overflow:visible; }");
  });
});
