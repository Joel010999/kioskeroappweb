import { describe, expect, it, vi, beforeEach } from "vitest";
import * as xlsx from "xlsx";
import {
  parseOrderExcel,
  parseQuantityValue,
  isCategorySeparatorRow,
  generateOrderTemplateWorkbook,
  validateExcelAgainstCatalog,
  confirmOrderFromExcel,
} from "./excel-import";
import {
  buildOrderWorkbook,
  buildReplenishmentWorkbook,
} from "@/features/excel/order-export";
import { RequestValidationError } from "@/server/validation/request";
import { query, withTransaction } from "@/server/db/client";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

describe("Importación de pedidos desde Excel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("1. parseQuantityValue", () => {
    it("parsea números directos", () => {
      expect(parseQuantityValue(12)).toBe(12);
      expect(parseQuantityValue(4.5)).toBe(4.5);
    });

    it("parsea strings con sufijo UNID (formato PEDIDO CENTRO)", () => {
      expect(parseQuantityValue("12 UNID")).toBe(12);
      expect(parseQuantityValue("48 UNID")).toBe(48);
      expect(parseQuantityValue("1000 UNID")).toBe(1000);
    });

    it("parsea strings con coma o punto decimal y sufijos", () => {
      expect(parseQuantityValue("12,5 u")).toBe(12.5);
      expect(parseQuantityValue("2.5 unidades")).toBe(2.5);
    });

    it("retorna null para cantidades inválidas o <= 0", () => {
      expect(parseQuantityValue(0)).toBeNull();
      expect(parseQuantityValue(-5)).toBeNull();
      expect(parseQuantityValue("0 UNID")).toBeNull();
      expect(parseQuantityValue("abc")).toBeNull();
      expect(parseQuantityValue("")).toBeNull();
      expect(parseQuantityValue(null)).toBeNull();
      expect(parseQuantityValue(undefined)).toBeNull();
    });
  });

  describe("2. isCategorySeparatorRow", () => {
    it("identifica filas de categorías como ALMACEN, CHOCOLATES", () => {
      expect(isCategorySeparatorRow(["ALMACEN"])).toBe(true);
      expect(isCategorySeparatorRow(["CHOCOLATES", null, null])).toBe(true);
      expect(isCategorySeparatorRow([null, "GALLETITAS"])).toBe(true);
    });

    it("no confunde filas con código o múltiples valores con separadores", () => {
      expect(isCategorySeparatorRow([2222, "ACEITE"])).toBe(false);
      expect(isCategorySeparatorRow(["2222", "ACEITE"])).toBe(false);
      expect(isCategorySeparatorRow([])).toBe(false);
    });
  });

  describe("3. parseOrderExcel - Archivo válido", () => {
    it("lee formato PEDIDO CENTRO con separadores de rubro y cantidades 'XX UNID'", () => {
      const aoa = [
        ["articulo", "descri", null, "stock", "PEDIDO"],
        ["ALMACEN"],
        [2222, "ACEITE CANUELAS 900cc (12)", null, 90, "12 UNID"],
        [11109, "ALICANTE-BICARBONATO 50G (12)", null, 222, "24 UNID"],
        ["FIGURITAS"],
        [5336, "ADRENALYN FIFA 2026 x12uni", null, 15, "10 UNID"],
      ];

      const wb = xlsx.utils.book_new();
      const ws = xlsx.utils.aoa_to_sheet(aoa);
      xlsx.utils.book_append_sheet(wb, ws, "Hoja1");
      const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

      const parsed = parseOrderExcel(buffer, "PEDIDO CENTRO.xlsx");
      expect(parsed.rows.length).toBe(3);
      expect(parsed.rows[0].articleId).toBe(2222);
      expect(parsed.rows[0].parsedQuantity).toBe(12);
      expect(parsed.rows[1].articleId).toBe(11109);
      expect(parsed.rows[1].parsedQuantity).toBe(24);
      expect(parsed.rows[2].articleId).toBe(5336);
      expect(parsed.rows[2].parsedQuantity).toBe(10);
      expect(parsed.fileHash).toBeDefined();
    });

    it("lee formato de plantilla con columnas Código, Descripción, Cantidad", () => {
      const aoa = [
        ["Código", "Descripción", "Cantidad"],
        [2222, "ACEITE CANUELAS", 10],
        [697, "FERRERO ROCHER", 5],
      ];

      const wb = xlsx.utils.book_new();
      const ws = xlsx.utils.aoa_to_sheet(aoa);
      xlsx.utils.book_append_sheet(wb, ws, "Pedido");
      const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

      const parsed = parseOrderExcel(buffer, "plantilla.xlsx");
      expect(parsed.rows.length).toBe(2);
      expect(parsed.rows[0].articleId).toBe(2222);
      expect(parsed.rows[0].parsedQuantity).toBe(10);
      expect(parsed.rows[1].articleId).toBe(697);
      expect(parsed.rows[1].parsedQuantity).toBe(5);
    });

    it("soporta formato CSV", () => {
      const csv = "articulo,descri,stock,PEDIDO\n2222,ACEITE,90,12 UNID\n11109,ALICANTE,222,6 UNID";
      const buffer = Buffer.from(csv, "utf-8");

      const parsed = parseOrderExcel(buffer, "pedido.csv");
      expect(parsed.rows.length).toBe(2);
      expect(parsed.rows[0].articleId).toBe(2222);
      expect(parsed.rows[0].parsedQuantity).toBe(12);
    });
  });

  describe("3b. Round-trip de archivos exportados por el propio sistema (QA-010)", () => {
    const workbookBuffer = (wb: xlsx.WorkBook) =>
      xlsx.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

    it("reimportar un pedido exportado (PEDIDO_#X.xlsx) preserva las cantidades exactas", () => {
      // Replica la evidencia de auditoría XLS2-02: Solicitado=50, Unidad="1 UN".
      const wb = buildOrderWorkbook({
        orderId: 42,
        status: "CONFIRMED",
        branchLabel: "Centro",
        planningDate: "2026-12-19",
        items: [
          {
            id: 1,
            article_id: 2222,
            product_name_snapshot: "ACEITE CANUELAS 900cc (12)",
            requested_quantity: 50,
            approved_quantity: null,
            prepared_quantity: null,
            dispatched_quantity: null,
            received_quantity: null,
            unit_measure_snapshot: "1 UN",
          },
          {
            id: 2,
            article_id: 697,
            product_name_snapshot: "FERRERO ROCHER T7 COLLECTION",
            requested_quantity: 7.5,
            approved_quantity: null,
            prepared_quantity: null,
            dispatched_quantity: null,
            received_quantity: null,
            unit_measure_snapshot: "1 UN",
          },
        ],
      });

      const parsed = parseOrderExcel(workbookBuffer(wb), "PEDIDO_#42_Centro.xlsx");

      const aceite = parsed.rows.find((r) => r.articleId === 2222);
      const ferrero = parsed.rows.find((r) => r.articleId === 697);
      expect(aceite?.parsedQuantity).toBe(50);
      expect(ferrero?.parsedQuantity).toBe(7.5);
    });

    it("la fila TOTALES del pedido exportado no se interpreta como producto", () => {
      const wb = buildOrderWorkbook({
        orderId: 42,
        status: "CONFIRMED",
        branchLabel: "Centro",
        planningDate: "2026-12-19",
        items: [
          {
            id: 1,
            article_id: 2222,
            product_name_snapshot: "ACEITE CANUELAS 900cc (12)",
            requested_quantity: 50,
            approved_quantity: null,
            prepared_quantity: null,
            dispatched_quantity: null,
            received_quantity: null,
            unit_measure_snapshot: "1 UN",
          },
        ],
      });

      const parsed = parseOrderExcel(workbookBuffer(wb), "PEDIDO_#42_Centro.xlsx");

      expect(
        parsed.rows.some(
          (r) =>
            String(r.rawCode ?? "").toUpperCase().includes("TOTAL") ||
            String(r.rawDescription ?? "").toUpperCase().includes("PRODUCTOS"),
        ),
      ).toBe(false);
      expect(parsed.rows.length).toBe(1);
    });

    it("reimportar una reposición exportada preserva las cantidades y omite TOTALES", () => {
      const wb = buildReplenishmentWorkbook({
        branchLabel: "Centro",
        planningDate: "2026-12-19",
        items: [
          {
            article_id: 2222,
            description: "ACEITE CANUELAS 900cc (12)",
            rubro: "ALMACEN",
            stock_current: 5,
            stock_depot: 100,
            suggested_quantity: 30,
            requested_quantity: 30,
            supply_mode: "DEPOT",
            supplier_code: "50001",
            selected: true,
          },
        ],
      });

      const parsed = parseOrderExcel(workbookBuffer(wb), "REPOSICION_Centro_2026-12-19.xlsx");

      const aceite = parsed.rows.find((r) => r.articleId === 2222);
      expect(aceite?.parsedQuantity).toBe(30);
      expect(
        parsed.rows.some((r) =>
          String(r.rawCode ?? "").toUpperCase().includes("TOTAL"),
        ),
      ).toBe(false);
    });

    it("ignora filas TOTAL y TOTALES en formatos ajenos al sistema", () => {
      const aoa = [
        ["articulo", "descri", null, "stock", "PEDIDO"],
        [2222, "ACEITE CANUELAS 900cc (12)", null, 90, "12 UNID"],
        [11109, "ALICANTE-BICARBONATO 50G (12)", null, 222, "24 UNID"],
        ["TOTALES", null, null, 312, "36 UNID"],
        ["TOTAL", null, null, null, null],
      ];

      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet(aoa), "Hoja1");
      const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

      const parsed = parseOrderExcel(buffer, "PEDIDO CENTRO.xlsx");
      expect(parsed.rows.length).toBe(2);
      expect(parsed.rows.every((r) => r.articleId !== null)).toBe(true);
    });

    it("el fallback de cantidad no cae en columnas de texto como Unidad", () => {
      // Encabezados reconocidos pero sin columna de cantidad: la última columna
      // es texto de unidad y no debe usarse como cantidad.
      const aoa = [
        ["Código", "Descripción", "Cantidad Pedida", "Unidad"],
        [2222, "ACEITE CANUELAS 900cc (12)", 50, "1 UN"],
      ];

      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet(aoa), "Hoja1");
      const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

      const parsed = parseOrderExcel(buffer, "formato-raro.xlsx");
      const row = parsed.rows.find((r) => r.articleId === 2222);
      // "Cantidad Pedida" no coincide exacto con los patrones, así que el fallback
      // debe elegir la columna numérica (50) y jamás el texto "1 UN".
      expect(row?.parsedQuantity).toBe(50);
    });

    it("el fallback de cantidad nunca usa la columna de código como cantidad", () => {
      const aoa = [
        ["Código", "Descripción", "Unidad"],
        [2222, "ACEITE CANUELAS 900cc (12)", "UN"],
      ];

      const wb = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet(aoa), "Hoja1");
      const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

      const parsed = parseOrderExcel(buffer, "sin-cantidad.xlsx");
      const row = parsed.rows.find((r) => r.articleId === 2222);
      // Sin columna de cantidad utilizable: la fila debe fallar en forma visible,
      // nunca importar el código 2222 como cantidad.
      expect(row?.parsedQuantity).not.toBe(2222);
    });
  });

  describe("4. parseOrderExcel - Archivo vacío, corrupto o fuera de límites", () => {
    it("falla si el archivo excede los 10 MB", () => {
      const hugeBuffer = Buffer.alloc(11 * 1024 * 1024);
      expect(() => parseOrderExcel(hugeBuffer, "huge.xlsx")).toThrow(RequestValidationError);
      expect(() => parseOrderExcel(hugeBuffer, "huge.xlsx")).toThrow(/10 MB/);
    });

    it("falla si el archivo está corrupto", () => {
      const corrupt = Buffer.from("esto no es un zip ni un excel");
      expect(() => parseOrderExcel(corrupt, "bad.xlsx")).toThrow(RequestValidationError);
    });

    it("falla si la hoja está vacía", () => {
      const wb = xlsx.utils.book_new();
      const ws = xlsx.utils.aoa_to_sheet([]);
      xlsx.utils.book_append_sheet(wb, ws, "Vacia");
      const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });
      expect(() => parseOrderExcel(buffer, "vacia.xlsx")).toThrow(RequestValidationError);
    });
  });

  describe("5. validateExcelAgainstCatalog - Validaciones de catálogo", () => {
    const mockScope = { organizationId: 1, sourceId: "pv_pos", branchId: 2 };

    it("valida productos existentes y detecta inexistentes, duplicados y cantidades inválidas", async () => {
      (query as any).mockResolvedValueOnce({
        rows: [
          {
            article_id: 2222,
            description: "ACEITE CANUELAS 900cc (12)",
            classification_code: "0114462",
            supplier_code: "50001",
            unit_measure: "UN",
            bulto: "12",
            stock_current: "90",
            is_active: true,
            depot_stock: "150",
            supply_mode: "DEPOT",
          },
          {
            article_id: 5336,
            description: "ADRENALYN FIFA 2026 x12uni",
            classification_code: "0170012",
            supplier_code: "50013",
            unit_measure: "UN",
            bulto: "12",
            stock_current: "5",
            is_active: true,
            depot_stock: "30",
            supply_mode: "DEPOT",
          },
        ],
      });

      const parsedRows = [
        // 1. Válido
        { rowNumber: 2, rawCode: "2222", rawDescription: "ACEITE", rawQuantity: "12 UNID", parsedQuantity: 12, articleId: 2222 },
        // 2. Producto inexistente
        { rowNumber: 3, rawCode: "99999", rawDescription: "INEXISTENTE", rawQuantity: "6 UNID", parsedQuantity: 6, articleId: 99999 },
        // 3. Cantidad inválida
        { rowNumber: 4, rawCode: "5336", rawDescription: "ADRENALYN", rawQuantity: "0", parsedQuantity: null, articleId: 5336 },
        // 4. Duplicado en el mismo archivo
        { rowNumber: 5, rawCode: "2222", rawDescription: "ACEITE", rawQuantity: "6 UNID", parsedQuantity: 6, articleId: 2222 },
      ];

      const result = await validateExcelAgainstCatalog(parsedRows, mockScope);

      // Resumen
      expect(result.summary.totalRows).toBe(4);
      expect(result.summary.validRows).toBe(2); // 1 válido + 1 duplicado con warning
      expect(result.summary.errorRows).toBe(2); // 1 inexistente + 1 cantidad inválida

      // Ítems validados
      expect(result.items.length).toBe(2);
      expect(result.items[0].articleId).toBe(2222);
      expect(result.items[0].status).toBe("VALID");
      expect(result.items[0].rubro).toBe("ALMACEN");

      // Duplicado marcado con status WARNING_DUPLICATE
      expect(result.items[1].articleId).toBe(2222);
      expect(result.items[1].status).toBe("WARNING_DUPLICATE");

      // No coincidentes / con errores
      expect(result.unmatchedRows.length).toBe(2);
      expect(result.unmatchedRows[0].rawCode).toBe("99999");
      expect(result.unmatchedRows[0].error).toContain("no encontrado");
      expect(result.unmatchedRows[1].rawCode).toBe("5336");
      expect(result.unmatchedRows[1].error).toContain("Cantidad inválida");
    });

    it("detecta artículos pertenecientes a otros proveedores cuando se especifica targetSupplier", async () => {
      (query as any).mockResolvedValueOnce({
        rows: [
          {
            article_id: 2222,
            description: "ACEITE CANUELAS 900cc (12)",
            classification_code: "0114462",
            supplier_code: "50350",
            unit_measure: "UN",
            bulto: "12",
            stock_current: "90",
            is_active: true,
            depot_stock: "150",
            supply_mode: "DEPOT",
          },
          {
            article_id: 3333,
            description: "TURRON ARCOR x50",
            classification_code: "0170012",
            supplier_code: "60642",
            unit_measure: "UN",
            bulto: "50",
            stock_current: "10",
            is_active: true,
            depot_stock: "100",
            supply_mode: "DEPOT",
          },
        ],
      });

      const parsedRows = [
        { rowNumber: 2, rawCode: "2222", rawDescription: "ACEITE", rawQuantity: "12 UNID", parsedQuantity: 12, articleId: 2222 },
        { rowNumber: 3, rawCode: "3333", rawDescription: "TURRON", rawQuantity: "5 UNID", parsedQuantity: 5, articleId: 3333 },
      ];

      const result = await validateExcelAgainstCatalog(parsedRows, mockScope, "50350");

      expect(result.summary.totalRows).toBe(2);
      expect(result.summary.incompatibleSupplierRows).toBe(1);

      const aceite = result.items.find((i) => i.articleId === 2222);
      const turron = result.items.find((i) => i.articleId === 3333);

      expect(aceite?.status).toBe("VALID");
      expect(aceite?.supplierMismatch).toBeFalsy();

      expect(turron?.status).toBe("WARNING_INCOMPATIBLE_SUPPLIER");
      expect(turron?.supplierMismatch).toBe(true);
      expect(turron?.message).toContain("Incompatible: pertenece a Prov. 60642");
    });

    it("asocia correctamente productos de Figuritas con rubro 'FIGURITAS'", async () => {
      (query as any).mockResolvedValueOnce({
        rows: [
          {
            article_id: 5336,
            description: "ADRENALYN FIFA 2026 x12uni",
            classification_code: "0170012",
            supplier_code: "50013",
            unit_measure: "UN",
            bulto: "12",
            stock_current: "10",
            is_active: true,
            depot_stock: "50",
            supply_mode: "DEPOT",
          },
        ],
      });

      const parsedRows = [
        { rowNumber: 2, rawCode: "5336", rawDescription: "ADRENALYN", rawQuantity: "12 UNID", parsedQuantity: 12, articleId: 5336 },
      ];

      const result = await validateExcelAgainstCatalog(parsedRows, mockScope);
      expect(result.items[0].rubro).toBe("FIGURITAS");
      expect(result.items[0].catalogDescription).toBe("ADRENALYN FIFA 2026 x12uni");
    });
  });

  describe("6. confirmOrderFromExcel - Creación e idempotencia", () => {
    const mockScope = { organizationId: 1, sourceId: "pv_pos", branchId: 2 };

    it("crea un pedido exitosamente respetando las reglas del sistema", async () => {
      const mockClient = {
        query: vi.fn(),
      };

      // 1. Idempotency check: not found
      mockClient.query.mockResolvedValueOnce({ rows: [] });
      // 2. Catalog lookup for articles
      mockClient.query.mockResolvedValueOnce({
        rows: [
          {
            article_id: 2222,
            description: "ACEITE CANUELAS 900cc (12)",
            classification_code: "0114462",
            supplier_code: "50001",
            unit_measure: "UN",
            bulto: "12",
            stock_current: "90",
            is_active: true,
          },
        ],
      });
      // 3. Insert order
      mockClient.query.mockResolvedValueOnce({
        rows: [{ id: "25", order_number: "3" }],
      });
      // 4. Insert events
      mockClient.query.mockResolvedValueOnce({ rows: [] });
      // 5. Insert order item
      mockClient.query.mockResolvedValueOnce({ rows: [] });

      (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));

      const result = await confirmOrderFromExcel({
        scope: mockScope,
        branchId: 2,
        planningDate: "2026-10-31",
        items: [{ article_id: 2222, requested_quantity: 12 }],
        notes: "PEDIDO CENTRO 12-9.xlsx",
        idempotencyToken: "token-12345",
        actorId: "1",
      });

      expect(result.created).toBe(true);
      expect(result.id).toBe(25);
      expect(result.order_number).toBe(3);
      expect(result.total_units).toBe(12);
      expect(result.items_count).toBe(1);

      // Verify order creation SQL was called with INTERNAL_REPLENISHMENT and CONFIRMED
      const insertOrderCall = mockClient.query.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO orders")
      );
      expect(insertOrderCall).toBeDefined();
      expect(insertOrderCall![0]).toContain("'CONFIRMED'");
      expect(insertOrderCall![0]).toContain("'INTERNAL_REPLENISHMENT'");
      expect(insertOrderCall![1]).toContain(2); // origin branch 2
      expect(insertOrderCall![1]).toContain("2026-10-31"); // planning date
    });

    it("previene duplicados mediante token de idempotencia ante reintentos", async () => {
      const mockClient = {
        query: vi.fn(),
      };

      // Idempotency check: already exists!
      mockClient.query.mockResolvedValueOnce({
        rows: [{ id: "25", order_number: "3" }],
      });

      (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));

      const result = await confirmOrderFromExcel({
        scope: mockScope,
        branchId: 2,
        planningDate: "2026-10-31",
        items: [{ article_id: 2222, requested_quantity: 12 }],
        idempotencyToken: "token-12345",
        actorId: "1",
      });

      expect(result.created).toBe(false);
      expect(result.id).toBe(25);
      expect(result.order_number).toBe(3);
      // No order insert was executed
      const insertCalls = mockClient.query.mock.calls.filter((call) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO orders")
      );
      expect(insertCalls.length).toBe(0);
    });

    it("falla si no hay ítems válidos para importar", async () => {
      await expect(
        confirmOrderFromExcel({
          scope: mockScope,
          branchId: 2,
          planningDate: "2026-10-31",
          items: [],
          idempotencyToken: "empty-token",
          actorId: "1",
        })
      ).rejects.toThrow(RequestValidationError);
    });

    it("rechaza artículos de otros proveedores cuando se especifica targetSupplier", async () => {
      const mockClient = {
        query: vi.fn(),
      };
      // Idempotency: not exists
      mockClient.query.mockResolvedValueOnce({ rows: [] });
      // Catalog query
      mockClient.query.mockResolvedValueOnce({
        rows: [
          {
            article_id: 2222,
            description: "ACEITE",
            classification_code: "01",
            supplier_code: "50350",
            unit_measure: "UN",
            bulto: "1",
            stock_current: "10",
            is_active: true,
          },
          {
            article_id: 3333,
            description: "TURRON",
            classification_code: "02",
            supplier_code: "60642",
            unit_measure: "UN",
            bulto: "1",
            stock_current: "10",
            is_active: true,
          },
        ],
      });
      (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));

      await expect(
        confirmOrderFromExcel(
          {
            scope: mockScope,
            branchId: 2,
            planningDate: "2026-10-31",
            items: [
              { article_id: 2222, requested_quantity: 10 },
              { article_id: 3333, requested_quantity: 5 },
            ],
            idempotencyToken: "foreign-sup-token",
            actorId: "1",
          },
          "50350",
        ),
      ).rejects.toThrow(RequestValidationError);
    });

    it("confirma con notas de proveedor y eventos con scope SUPPLIER cuando targetSupplier coincide", async () => {
      const mockClient = {
        query: vi.fn(),
      };
      // Idempotency: not exists
      mockClient.query.mockResolvedValueOnce({ rows: [] });
      // Catalog query
      mockClient.query.mockResolvedValueOnce({
        rows: [
          {
            article_id: 2222,
            description: "ACEITE",
            classification_code: "01",
            supplier_code: "50350",
            unit_measure: "UN",
            bulto: "1",
            stock_current: "10",
            is_active: true,
          },
        ],
      });
      // Order insert
      mockClient.query.mockResolvedValueOnce({
        rows: [{ id: "10", order_number: "5" }],
      });
      // Events insert
      mockClient.query.mockResolvedValueOnce({ rows: [] });
      // Order items insert
      mockClient.query.mockResolvedValueOnce({ rows: [] });

      (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));

      const result = await confirmOrderFromExcel(
        {
          scope: mockScope,
          branchId: 2,
          planningDate: "2026-10-31",
          items: [{ article_id: 2222, requested_quantity: 10 }],
          idempotencyToken: "valid-sup-token",
          actorId: "1",
        },
        "50350",
      );

      expect(result.created).toBe(true);
      expect(result.id).toBe(10);
      expect(result.order_number).toBe(5);

      const orderInsert = mockClient.query.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO orders"),
      );
      expect(orderInsert).toBeDefined();
      expect(orderInsert![1][5]).toContain("Proveedor 50350");

      const eventsInsert = mockClient.query.mock.calls.find((call) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO order_events"),
      );
      expect(eventsInsert).toBeDefined();
      expect(eventsInsert![1][1]).toContain('"scope":"SUPPLIER"');
      expect(eventsInsert![1][1]).toContain('"supplier":"50350"');
    });
  });

  describe("6b. QA-011 - confirmOrderFromExcel rechaza artículos no permitidos", () => {
    const mockScope = { organizationId: 1, sourceId: "pv_pos", branchId: 2 };

    const setupTx = (catalogRows: any[]) => {
      const mockClient = { query: vi.fn() };
      // Idempotency check: not found
      mockClient.query.mockResolvedValueOnce({ rows: [] });
      // Catalog lookup
      mockClient.query.mockResolvedValueOnce({ rows: catalogRows });
      mockClient.query.mockResolvedValue({ rows: [] });
      (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));
      return mockClient;
    };

    const catalogRow = (overrides: Record<string, unknown>) => ({
      article_id: 2222,
      description: "ACEITE CANUELAS 900cc (12)",
      classification_code: "0114462",
      supplier_code: "50001",
      unit_measure: "UN",
      bulto: "12",
      stock_current: "90",
      is_active: true,
      supply_mode: "DEPOT",
      ...overrides,
    });

    const confirmInput = (items: Array<{ article_id: number; requested_quantity: number }>) => ({
      scope: mockScope,
      branchId: 2,
      planningDate: "2026-10-31",
      items,
      idempotencyToken: `tok-${Math.random()}`,
      actorId: "1",
    });

    it("rechaza artículos inexistentes en el catálogo de la sucursal (XLS-06)", async () => {
      setupTx([catalogRow({})]);

      await expect(
        confirmOrderFromExcel(
          confirmInput([
            { article_id: 2222, requested_quantity: 10 },
            { article_id: 9999999, requested_quantity: 5 },
          ]),
        ),
      ).rejects.toThrow(/9999999/);
    });

    it("rechaza artículos inactivos en Alegón (Estado='0')", async () => {
      setupTx([catalogRow({ is_active: false })]);

      await expect(
        confirmOrderFromExcel(confirmInput([{ article_id: 2222, requested_quantity: 10 }])),
      ).rejects.toThrow(/inactivo/i);
    });

    it("rechaza artículos de proveedor directo hacia el depósito (XLS-07)", async () => {
      setupTx([catalogRow({ supply_mode: "DIRECT_SUPPLIER" })]);

      await expect(
        confirmOrderFromExcel(confirmInput([{ article_id: 2222, requested_quantity: 10 }])),
      ).rejects.toThrow(/proveedor directo/i);
    });

    it("permite artículos sin regla de abastecimiento configurada (UNDEFINED)", async () => {
      const mockClient = { query: vi.fn() };
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // idempotency
        .mockResolvedValueOnce({ rows: [catalogRow({ supply_mode: "UNDEFINED" })] }) // catalog
        .mockResolvedValueOnce({ rows: [{ id: "30", order_number: "7" }] }) // insert order
        .mockResolvedValue({ rows: [] }); // events/items
      (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));

      const result = await confirmOrderFromExcel(
        confirmInput([{ article_id: 2222, requested_quantity: 10 }]),
      );
      expect(result.created).toBe(true);
    });

    it("guarda package_units_snapshot como número parseado y nunca como texto crudo", async () => {
      const mockClient = { query: vi.fn() };
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // idempotency
        .mockResolvedValueOnce({
          rows: [
            catalogRow({ article_id: 2222, bulto: "12" }),
            catalogRow({ article_id: 3333, bulto: "12 UN" }),
          ],
        }) // catalog
        .mockResolvedValueOnce({ rows: [{ id: "31", order_number: "8" }] }) // insert order
        .mockResolvedValueOnce({ rows: [] }) // events
        .mockResolvedValue({ rows: [] }); // items
      (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));

      await confirmOrderFromExcel(
        confirmInput([
          { article_id: 2222, requested_quantity: 10 },
          { article_id: 3333, requested_quantity: 4 },
        ]),
      );

      const itemInserts = mockClient.query.mock.calls.filter((call) =>
        typeof call[0] === "string" && call[0].includes("INSERT INTO order_items"),
      );
      expect(itemInserts.length).toBe(2);
      const aceite = itemInserts.find((call) => call[1].includes(2222));
      const otro = itemInserts.find((call) => call[1].includes(3333));
      // El último parámetro es package_units_snapshot
      expect(aceite![1][aceite![1].length - 1]).toBe(12);
      expect(otro![1][otro![1].length - 1]).toBeNull();
    });
  });

  describe("6c. QA-011 - validateExcelAgainstCatalog clasifica errores bloqueantes", () => {
    const mockScope = { organizationId: 1, sourceId: "pv_pos", branchId: 2 };

    it("marca artículos inactivos y de proveedor directo como errores, no advertencias", async () => {
      (query as any).mockResolvedValueOnce({
        rows: [
          {
            article_id: 2222,
            description: "ACEITE CANUELAS 900cc (12)",
            classification_code: "0114462",
            supplier_code: "50001",
            unit_measure: "UN",
            bulto: "12",
            stock_current: "90",
            depot_stock: "150",
            supply_mode: "DEPOT",
            is_active: true,
          },
          {
            article_id: 5555,
            description: "PRODUCTO DISCONTINUADO",
            classification_code: "0114462",
            supplier_code: "50001",
            unit_measure: "UN",
            bulto: "1",
            stock_current: "0",
            depot_stock: "0",
            supply_mode: "DEPOT",
            is_active: false,
          },
          {
            article_id: 910002,
            description: "CIGARRILLOS DIRECTOS",
            classification_code: "0010012",
            supplier_code: "50099",
            unit_measure: "ATADO",
            bulto: "10",
            stock_current: "10",
            depot_stock: "0",
            supply_mode: "DIRECT_SUPPLIER",
            is_active: true,
          },
        ],
      });

      const parsedRows = [
        { rowNumber: 2, rawCode: "2222", rawDescription: "ACEITE", rawQuantity: "12 UNID", parsedQuantity: 12, articleId: 2222 },
        { rowNumber: 3, rawCode: "5555", rawDescription: "DISCONTINUADO", rawQuantity: "6 UNID", parsedQuantity: 6, articleId: 5555 },
        { rowNumber: 4, rawCode: "910002", rawDescription: "CIGARRILLOS", rawQuantity: "50 UNID", parsedQuantity: 50, articleId: 910002 },
      ];

      const result = await validateExcelAgainstCatalog(parsedRows, mockScope);

      const activo = result.items.find((i) => i.articleId === 2222);
      const inactivo = result.items.find((i) => i.articleId === 5555);
      const directo = result.items.find((i) => i.articleId === 910002);

      expect(activo?.status).toBe("VALID");
      expect(inactivo?.status).toBe("ERROR_INACTIVE");
      expect(directo?.status).toBe("ERROR_DIRECT_SUPPLIER");
      expect(result.summary.errorRows).toBe(2);
      expect(result.summary.warningRows).toBe(0);
    });
  });

  describe("7. generateOrderTemplateWorkbook - Plantilla Excel", () => {
    it("genera un archivo Excel válido con hojas 'Pedido' e 'Instrucciones'", () => {
      const buffer = generateOrderTemplateWorkbook();
      expect(buffer).toBeInstanceOf(Buffer);

      const wb = xlsx.read(buffer, { type: "buffer" });
      expect(wb.SheetNames).toContain("Pedido");
      expect(wb.SheetNames).toContain("Instrucciones");

      const orderSheet = wb.Sheets["Pedido"];
      const rows = xlsx.utils.sheet_to_json<any[]>(orderSheet, { header: 1 });
      expect(rows[0]).toEqual(["Código", "Descripción", "Cantidad", "Observaciones"]);
      expect(rows.length).toBeGreaterThan(3);
    });
  });
});
