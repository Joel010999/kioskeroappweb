import { describe, expect, it } from "vitest";
import { parseUserMessage, resolvePeriodFromText } from "./router";

describe("WhatsApp NLP Router & Intent Parsing", () => {
  const refDate = new Date("2026-10-18T12:00:00.000Z");

  describe("Greetings & Help", () => {
    it("recognizes greetings in Argentine Spanish", () => {
      expect(parseUserMessage("Hola", refDate).type).toBe("GREETING");
      expect(parseUserMessage("Buenas tardes", refDate).type).toBe("GREETING");
      expect(parseUserMessage("Che qué tal", refDate).type).toBe("GREETING");
      expect(parseUserMessage("Buen día", refDate).type).toBe("GREETING");
    });

    it("recognizes help requests", () => {
      expect(parseUserMessage("Ayuda", refDate).type).toBe("HELP");
      expect(parseUserMessage("¿Qué podés hacer?", refDate).type).toBe("HELP");
      expect(parseUserMessage("Comandos disponibles", refDate).type).toBe("HELP");
      expect(parseUserMessage("Menu de opciones", refDate).type).toBe("HELP");
    });
  });

  describe("Stock Queries", () => {
    it("parses stock by product name and branch", () => {
      const res = parseUserMessage("¿Cuánto stock de alfajor havanna hay en Centro?", refDate);
      expect(res.type).toBe("STOCK_PRODUCT");
      expect(res.slots.productSearch).toBe("alfajor havanna");
      expect(res.slots.branchTarget).toBe("CENTRO");
      expect(res.slots.branchId).toBe(2);
    });

    it("parses stock in Jardín", () => {
      const res = parseUserMessage("Stock pepitos en Jardín", refDate);
      expect(res.type).toBe("STOCK_PRODUCT");
      expect(res.slots.productSearch).toBe("pepitos");
      expect(res.slots.branchTarget).toBe("JARDIN");
      expect(res.slots.branchId).toBe(3);
    });

    it("parses stock in Depósito", () => {
      const res = parseUserMessage("¿Cuánto stock de este producto hay en el depósito?", refDate);
      expect(res.type).toBe("STOCK_PRODUCT");
      expect(res.slots.branchTarget).toBe("DEPOSITO");
      expect(res.slots.branchId).toBe(1);
    });

    it("parses stock by article ID", () => {
      const res = parseUserMessage("Stock artículo 1052", refDate);
      expect(res.type).toBe("STOCK_PRODUCT");
      expect(res.slots.articleId).toBe(1052);
    });

    it("defaults branch target to ALL when not specified", () => {
      const res = parseUserMessage("Stock alfajor marplatense", refDate);
      expect(res.type).toBe("STOCK_PRODUCT");
      expect(res.slots.branchTarget).toBe("ALL");
      expect(res.slots.productSearch).toBe("alfajor marplatense");
    });

    it("recognizes stock out alerts and quiebres", () => {
      const res1 = parseUserMessage("¿Qué productos están sin stock en Jardín?", refDate);
      expect(res1.type).toBe("STOCK_OUT_ALERT");
      expect(res1.slots.branchTarget).toBe("JARDIN");

      const res2 = parseUserMessage("Quiebres de stock Centro", refDate);
      expect(res2.type).toBe("STOCK_OUT_ALERT");
      expect(res2.slots.branchTarget).toBe("CENTRO");

      const res3 = parseUserMessage("Stock negativo", refDate);
      expect(res3.type).toBe("STOCK_OUT_ALERT");
    });
  });

  describe("Replenishment Queries", () => {
    it("parses replenishment for a specific branch", () => {
      const res = parseUserMessage("¿Qué productos necesitan reposición en Jardín?", refDate);
      expect(res.type).toBe("REPLENISHMENT");
      expect(res.slots.branchTarget).toBe("JARDIN");
      expect(res.slots.branchId).toBe(3);
      expect(res.slots.needsClarification).toBeFalsy();
    });

    it("requests clarification when branch is missing for replenishment", () => {
      const res = parseUserMessage("Sugerencias de reposición", refDate);
      expect(res.type).toBe("REPLENISHMENT");
      expect(res.slots.needsClarification).toBe(true);
      expect(res.slots.clarificationMessage).toContain("Centro");
      expect(res.slots.clarificationMessage).toContain("Jardín");
    });
  });

  describe("Orders Queries", () => {
    it("parses order detail by visible order number (#3)", () => {
      const res1 = parseUserMessage("Pedido #3", refDate);
      expect(res1.type).toBe("ORDER_DETAIL");
      expect(res1.slots.orderNumber).toBe(3);

      const res2 = parseUserMessage("Detalle del pedido 2", refDate);
      expect(res2.type).toBe("ORDER_DETAIL");
      expect(res2.slots.orderNumber).toBe(2);

      const res3 = parseUserMessage("Orden #15", refDate);
      expect(res3.type).toBe("ORDER_DETAIL");
      expect(res3.slots.orderNumber).toBe(15);
    });

    it("parses pending orders", () => {
      const res1 = parseUserMessage("¿Qué pedidos siguen pendientes?", refDate);
      expect(res1.type).toBe("ORDERS_PENDING");

      const res2 = parseUserMessage("Pedidos pendientes de preparación", refDate);
      expect(res2.type).toBe("ORDERS_PENDING");
    });

    it("parses recent orders query", () => {
      const res = parseUserMessage("¿Cuál fue el último pedido de Centro?", refDate);
      expect(res.type).toBe("ORDERS_RECENT");
      expect(res.slots.branchTarget).toBe("CENTRO");
      expect(res.slots.branchId).toBe(2);
    });
  });

  describe("Suppliers & Products", () => {
    it("identifies supplier of a product", () => {
      const res = parseUserMessage("¿De qué proveedor es este artículo 1052?", refDate);
      expect(res.type).toBe("PRODUCT_SUPPLIER");
      expect(res.slots.articleId).toBe(1052);
    });

    it("searches products of a supplier", () => {
      const res = parseUserMessage("Productos del proveedor Arcor", refDate);
      expect(res.type).toBe("SUPPLIER_PRODUCTS");
      expect(res.slots.supplierSearch).toContain("arcor");
    });
  });

  describe("Metrics & Historical Periods", () => {
    it("parses named month 'septiembre'", () => {
      const res = parseUserMessage("¿Qué pasó durante septiembre?", refDate);
      expect(res.type).toBe("METRICS_SUMMARY");
      expect(res.slots.periodType).toBe("named_month");
      expect(res.slots.period?.from).toBe("2026-09-01");
      expect(res.slots.period?.to).toBe("2026-09-30");
    });

    it("parses 'hoy', 'ayer', 'esta semana'", () => {
      const resHoy = parseUserMessage("Resumen de hoy", refDate);
      expect(resHoy.type).toBe("METRICS_SUMMARY");
      expect(resHoy.slots.periodType).toBe("today");
      expect(resHoy.slots.period?.from).toBe("2026-10-18");

      const resAyer = parseUserMessage("Resumen de ayer", refDate);
      expect(resAyer.type).toBe("METRICS_SUMMARY");
      expect(resAyer.slots.periodType).toBe("yesterday");
      expect(resAyer.slots.period?.from).toBe("2026-10-17");

      const resSemana = parseUserMessage("Resumen esta semana", refDate);
      expect(resSemana.type).toBe("METRICS_SUMMARY");
      expect(resSemana.slots.periodType).toBe("this_week");
    });

    it("routes negative sales assertions to metrics instead of product search", () => {
      const cases = [
        "hoy no vendi nada",
        "hoy no se vendio nada",
        "ayer no vendimos nada",
        "hoy no hubo ventas de nada",
      ];

      for (const text of cases) {
        const res = parseUserMessage(text, refDate);
        expect(res.type).toBe("METRICS_SUMMARY");
      }
    });

    it("parses period comparison", () => {
      const res = parseUserMessage("Comparame este mes con el anterior", refDate);
      expect(res.type).toBe("METRICS_COMPARISON");
    });

    it("parses top products", () => {
      const res = parseUserMessage("Artículos más vendidos del mes", refDate);
      expect(res.type).toBe("METRICS_TOP_PRODUCTS");
    });

    it("parses system health & data freshness", () => {
      const res = parseUserMessage("Estado de sincronización del sistema", refDate);
      expect(res.type).toBe("SYSTEM_HEALTH");
    });
  });

  describe("Low Stock & Branch-Specific Stock Queries", () => {
    it("parses low stock query in Depósito Central", () => {
      const res = parseUserMessage("¿Qué productos tienen stock bajo en el Depósito Central?", refDate);
      expect(res.type).toBe("STOCK_LOW");
      expect(res.slots.branchTarget).toBe("DEPOSITO");
      expect(res.slots.branchId).toBe(1);
    });

    it("parses low stock query in Centro", () => {
      const res = parseUserMessage("Stock bajo en Centro", refDate);
      expect(res.type).toBe("STOCK_LOW");
      expect(res.slots.branchTarget).toBe("CENTRO");
      expect(res.slots.branchId).toBe(2);
    });

    it("parses general low stock query", () => {
      const res = parseUserMessage("Productos con menor stock", refDate);
      expect(res.type).toBe("STOCK_LOW");
    });
  });

  describe("Orders Queries (Strict Separation from Stock)", () => {
    it("routes '¿Qué pedidos hay?' to ORDERS_RECENT, never to STOCK_PRODUCT", () => {
      const res = parseUserMessage("¿Qué pedidos hay?", refDate);
      expect(res.type).toBe("ORDERS_RECENT");
    });

    it("routes 'Pedidos registrados' to ORDERS_RECENT, never to STOCK_PRODUCT", () => {
      const res = parseUserMessage("Pedidos registrados", refDate);
      expect(res.type).toBe("ORDERS_RECENT");
    });

    it("routes '¿Cuáles son los últimos pedidos?' to ORDERS_RECENT", () => {
      const res = parseUserMessage("¿Cuáles son los últimos pedidos?", refDate);
      expect(res.type).toBe("ORDERS_RECENT");
    });
  });

  describe("Numeric Menu Shortcuts", () => {
    it("handles option 1 as stock query", () => {
      const res = parseUserMessage("1", refDate);
      expect(res.type).toBe("STOCK_PRODUCT");
      expect(res.slots.needsClarification).toBe(true);
    });

    it("handles option 2 as recent orders", () => {
      const res = parseUserMessage("2", refDate);
      expect(res.type).toBe("ORDERS_RECENT");
    });

    it("handles option 3 as replenishment", () => {
      const res = parseUserMessage("3", refDate);
      expect(res.type).toBe("REPLENISHMENT");
      expect(res.slots.needsClarification).toBe(true);
    });

    it("handles option 4 as business summary", () => {
      const res = parseUserMessage("4", refDate);
      expect(res.type).toBe("METRICS_SUMMARY");
    });

    it("handles option 5 as replenishment excel requiring rubro", () => {
      const res = parseUserMessage("5", refDate);
      expect(res.type).toBe("REPLENISHMENT_EXCEL");
      expect(res.slots.wantsExcel).toBe(true);
      expect(res.slots.needsClarification).toBe(true);
      expect(res.slots.clarificationType).toBe("RUBRO");
      expect(res.slots.clarificationMessage).toContain("Chocolates");
      expect(res.slots.clarificationMessage).toContain("Centro");
    });

    it("handles option 6 as inventory excel requiring rubro", () => {
      const res = parseUserMessage("6", refDate);
      expect(res.type).toBe("INVENTORY_EXCEL");
      expect(res.slots.wantsExcel).toBe(true);
      expect(res.slots.needsClarification).toBe(true);
      expect(res.slots.clarificationType).toBe("RUBRO");
      expect(res.slots.pendingIntentType).toBe("INVENTORY_EXCEL");
      expect(res.slots.clarificationMessage).toContain("Chocolates");
      expect(res.slots.clarificationMessage).toContain("catálogo general");

      const resText = parseUserMessage("opcion 6", refDate);
      expect(resText.type).toBe("INVENTORY_EXCEL");
      expect(resText.slots.needsClarification).toBe(true);
    });

    it("handles option 7 as inventory excel requiring supplier", () => {
      const res = parseUserMessage("7", refDate);
      expect(res.type).toBe("INVENTORY_EXCEL");
      expect(res.slots.wantsExcel).toBe(true);
      expect(res.slots.needsClarification).toBe(true);
      expect(res.slots.clarificationType).toBe("SUPPLIER");
      expect(res.slots.pendingIntentType).toBe("INVENTORY_EXCEL");
      expect(res.slots.clarificationMessage).toContain("Arcor");
      expect(res.slots.clarificationMessage).toContain("50350");

      const resText = parseUserMessage("opción 7", refDate);
      expect(resText.type).toBe("INVENTORY_EXCEL");
      expect(resText.slots.needsClarification).toBe(true);
    });

    it("handles generic 'inventario por rubro' and 'inventario por proveedor' queries", () => {
      const byRubro = parseUserMessage("Inventario por rubro", refDate);
      expect(byRubro.type).toBe("INVENTORY_REPORT");
      expect(byRubro.slots.needsClarification).toBe(true);
      expect(byRubro.slots.clarificationType).toBe("RUBRO");

      const byRubroExcel = parseUserMessage("Excel por rubro", refDate);
      expect(byRubroExcel.type).toBe("INVENTORY_EXCEL");
      expect(byRubroExcel.slots.wantsExcel).toBe(true);
      expect(byRubroExcel.slots.needsClarification).toBe(true);
      expect(byRubroExcel.slots.clarificationType).toBe("RUBRO");

      const bySup = parseUserMessage("Inventario por proveedor", refDate);
      expect(bySup.type).toBe("INVENTORY_REPORT");
      expect(bySup.slots.needsClarification).toBe(true);
      expect(bySup.slots.clarificationType).toBe("SUPPLIER");

      const bySupExcel = parseUserMessage("Excel por proveedor", refDate);
      expect(bySupExcel.type).toBe("INVENTORY_EXCEL");
      expect(bySupExcel.slots.wantsExcel).toBe(true);
      expect(bySupExcel.slots.needsClarification).toBe(true);
      expect(bySupExcel.slots.clarificationType).toBe("SUPPLIER");
    });

    it("routes direct complete inventory requests by rubro or supplier to INVENTORY_EXCEL", () => {
      const rubroExcel = parseUserMessage("Excel completo de cigarrillos", refDate);
      expect(rubroExcel.type).toBe("INVENTORY_EXCEL");
      expect(rubroExcel.slots.targetRubro).toBe("CIGARRILLOS");
      expect(rubroExcel.slots.wantsExcel).toBe(true);
      expect(rubroExcel.slots.needsClarification).toBe(false);

      const rubroPrefix = parseUserMessage("Excel rubro galletitas", refDate);
      expect(rubroPrefix.type).toBe("INVENTORY_EXCEL");
      expect(rubroPrefix.slots.targetRubro).toBe("GALLETITAS");
      expect(rubroPrefix.slots.needsClarification).toBe(false);

      const supExcel = parseUserMessage("Excel completo de Arcor", refDate);
      expect(supExcel.type).toBe("INVENTORY_EXCEL");
      expect(supExcel.slots.supplierName).toBe("Arcor");
      expect(supExcel.slots.wantsExcel).toBe(true);
      expect(supExcel.slots.needsClarification).toBe(false);

      const supCode = parseUserMessage("Excel del proveedor 50350", refDate);
      expect(supCode.type).toBe("INVENTORY_EXCEL");
      expect(supCode.slots.supplierCode).toBe("50350");
      expect(supCode.slots.needsClarification).toBe(false);

      const supInv = parseUserMessage("Planilla de inventario proveedor 50350", refDate);
      expect(supInv.type).toBe("INVENTORY_EXCEL");
      expect(supInv.slots.supplierCode).toBe("50350");
    });
  });

  describe("Next Delivery & Ambiguous Queries", () => {
    it("routes '¿Cuándo llega el próximo pedido?' to NEXT_DELIVERY", () => {
      const res = parseUserMessage("¿Cuándo llega el próximo pedido?", refDate);
      expect(res.type).toBe("NEXT_DELIVERY");
    });

    it("routes '¿Qué tengo pendiente?' to AMBIGUOUS_PENDING", () => {
      const res = parseUserMessage("¿Qué tengo pendiente?", refDate);
      expect(res.type).toBe("AMBIGUOUS_PENDING");
      expect(res.slots.needsClarification).toBe(true);
    });

    it("routes '¿Cuánto tengo que comprar?' to PURCHASE_QUERY", () => {
      const res = parseUserMessage("¿Cuánto tengo que comprar?", refDate);
      expect(res.type).toBe("PURCHASE_QUERY");
    });
  });
});
