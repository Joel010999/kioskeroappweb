import { describe, expect, it, vi } from "vitest";
import * as xlsx from "xlsx";

vi.mock("@/server/db/client", () => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
}));

import { withTransaction } from "@/server/db/client";
import { confirmOrderFromExcel, generateOrderTemplateWorkbook, parseOrderExcel } from "./excel-import";

describe("parseOrderExcel - selección de hoja en la plantilla del sistema", () => {
  it("elige la hoja 'Pedido' aunque 'Instrucciones' tenga más filas", () => {
    const template = generateOrderTemplateWorkbook();
    const wb = xlsx.read(template, { type: "buffer" });
    // Simular que el encargado completó la plantilla con 2 productos reales
    const ws = wb.Sheets["Pedido"];
    xlsx.utils.sheet_add_aoa(ws, [[2222, "ACEITE CANUELAS 900cc (12)", 12, ""], [11109, "ALICANTE-BICARBONATO 50G (12)", 24, ""]], { origin: 5 });
    const buffer = xlsx.write(wb, { type: "buffer", bookType: "xlsx" });

    const parsed = parseOrderExcel(buffer, "pedido-completado.xlsx");
    const codes = parsed.rows.map((r) => r.rawCode);
    expect(codes).toContain("2222");
    expect(codes).toContain("11109");
    // No debe leer texto de la hoja Instrucciones como si fueran productos
    expect(parsed.rows.every((r) => !String(r.rawDescription ?? "").toUpperCase().includes("INSTRUCCIONES"))).toBe(true);
  });
});

describe("confirmOrderFromExcel - artículos duplicados en el archivo", () => {
  const mockScope = { organizationId: 1, sourceId: "pv_pos", branchId: 2 };

  it("consolida las cantidades del mismo artículo en una sola línea de pedido", async () => {
    const mockClient = { query: vi.fn() };
    // 1. Idempotency check: not found
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    // 2. Catalog lookup
    mockClient.query.mockResolvedValueOnce({
      rows: [{
        article_id: 2222, description: "ACEITE", classification_code: "01",
        supplier_code: "50001", unit_measure: "UN", bulto: "12", stock_current: "90", is_active: true,
      }],
    });
    // 3. Insert order
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: "25", order_number: "3" }] });
    // 4+ events/items
    mockClient.query.mockResolvedValue({ rows: [] });

    (withTransaction as any).mockImplementation(async (cb: any) => cb(mockClient));

    const result = await confirmOrderFromExcel({
      scope: mockScope,
      branchId: 2,
      planningDate: "2026-12-19",
      items: [
        { article_id: 2222, requested_quantity: 12 },
        { article_id: 2222, requested_quantity: 8 },
      ],
      idempotencyToken: "dup-token",
      actorId: "1",
    });

    expect(result.created).toBe(true);
    expect(result.items_count).toBe(1);
    expect(result.total_units).toBe(20);

    const itemInserts = mockClient.query.mock.calls.filter((call) =>
      typeof call[0] === "string" && call[0].includes("INSERT INTO order_items")
    );
    expect(itemInserts.length).toBe(1);
    expect(itemInserts[0][1]).toContain(20);
  });
});
