import { beforeEach, describe, expect, it, vi } from "vitest";
import { processIncomingMessage } from "./processor";
import { clearMemoryDeduplicationCache } from "./deduplication";
import { clearAllPaginatedLists, clearAllPendingClarifications } from "./context";
import { queryLowStock, queryDepositAvailability } from "./queries";

vi.mock("@/server/db/client", () => ({
  query: vi.fn().mockRejectedValue(new Error("DB not configured in unit test")),
  withTransaction: vi.fn(),
}));

vi.mock("./queries", () => ({
  queryPeriodOverview: vi.fn().mockResolvedValue({
    periodLabel: "Este mes",
    branchName: "Centro",
    current: { netUnits: 10, movements: 3 },
    previous: { netUnits: 8, movements: 2 },
    topProducts: [],
  }),
  queryTopProductsMetrics: vi.fn().mockResolvedValue({ items: [] }),
  queryProductStock: vi.fn().mockResolvedValue({ items: [], totalFound: 0 }),
  queryLowStock: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  queryStockAlerts: vi.fn().mockResolvedValue({}),
  queryReplenishment: vi.fn().mockResolvedValue({ items: [] }),
  queryOrderDetail: vi.fn().mockResolvedValue(null),
  queryPendingOrders: vi.fn().mockResolvedValue({ orders: [] }),
  queryRecentOrders: vi.fn().mockResolvedValue([]),
  queryProductSupplier: vi.fn().mockResolvedValue([]),
  querySupplierProducts: vi.fn().mockResolvedValue([]),
  queryDepositAvailability: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  queryCompleteInventory: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  queryInventoryExcelData: vi.fn().mockResolvedValue({ items: [] }),
  queryReplenishmentExcelData: vi.fn().mockResolvedValue({ items: [] }),
  querySystemHealthStatus: vi.fn().mockResolvedValue({}),
  queryExplainSuggestion: vi.fn().mockResolvedValue({ found: false }),
  resolveScope: vi.fn().mockResolvedValue({ organizationId: 1, sourceId: "pv", branchId: 2 }),
}));

vi.mock("@/server/ai/openai", () => ({
  isOpenAiConfigured: vi.fn().mockReturnValue(false),
  interpretMessage: vi.fn(),
  transcribeAudio: vi.fn().mockResolvedValue(null),
}));

function buildLowStockItems(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    articleId: 1000 + i,
    description: `Artículo ${String(i + 1).padStart(2, "0")}`,
    saldo: -5 + i,
    stockStatus: i < 5 ? ("OUT_OF_STOCK" as const) : ("AVAILABLE" as const),
  }));
}

function buildDepotItems(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    articleId: 2000 + i,
    description: `Depósito ${String(i + 1).padStart(2, "0")}`,
    branchStock: 0,
    depotStock: 100 - i,
    rubro: "CARAMELOS",
  }));
}

describe("QA-014: stock bajo y disponibilidad de depósito muestran todos los resultados paginados", () => {
  const allowedNumbers = "5491112345678";
  let sentReplies: Array<{ to: string; text: string }> = [];
  let msgCounter = 0;

  const mockSend = vi.fn().mockImplementation(async (to: string, text: string) => {
    sentReplies.push({ to, text });
    return { success: true, messageId: "wamid.REPLY_PAG" };
  });

  beforeEach(() => {
    clearMemoryDeduplicationCache();
    clearAllPendingClarifications();
    clearAllPaginatedLists();
    sentReplies = [];
    msgCounter = 0;
    vi.clearAllMocks();
  });

  async function send(textBody: string) {
    msgCounter += 1;
    return processIncomingMessage({
      messageId: `wamid.PAG_${msgCounter}`,
      senderPhone: "5491112345678",
      textBody,
      configuredAllowedEnv: allowedNumbers,
      sendMessageFn: mockSend,
    });
  }

  it("'stock bajo' pagina la lista completa: página 1 con pie, 'ver más' continúa, todos los artículos son alcanzables", async () => {
    // 23 artículos con WHATSAPP_PAGE_SIZE=10 → 3 páginas. Antes del arreglo,
    // solo se veían los primeros 10 truncados por código y los otros 13 eran invisibles.
    vi.mocked(queryLowStock).mockResolvedValue({
      items: buildLowStockItems(23),
      total: 23,
      branchName: "Centro",
      branchId: 2,
      isCurrent: true,
    } as never);

    const first = await send("stock bajo en centro");
    expect(first.processed).toBe(true);
    expect(first.intent).toBe("STOCK_LOW");
    expect(first.replyText).toBeDefined();

    // La primera página muestra el primer artículo pero NO el de la posición 15.
    expect(first.replyText).toContain("Artículo 01");
    expect(first.replyText).not.toContain("Artículo 15");
    // El pie indica el total real y cómo seguir.
    expect(first.replyText).toMatch(/1.10.*de \*?23/);
    expect(first.replyText).toContain("ver más");

    const second = await send("ver más");
    expect(second.intent).toBe("STOCK_LOW");
    // La segunda página muestra los artículos 11-20.
    expect(second.replyText).toContain("Artículo 11");
    expect(second.replyText).toContain("Artículo 20");
    expect(second.replyText).not.toContain("Artículo 01");
    expect(second.replyText).not.toContain("Artículo 23");

    const third = await send("ver más");
    expect(third.intent).toBe("STOCK_LOW");
    // La tercera página muestra los últimos 3 artículos — los peores/últimos del
    // orden completo ya no quedan invisibles.
    expect(third.replyText).toContain("Artículo 21");
    expect(third.replyText).toContain("Artículo 23");
  });

  it("'ver todos' entrega la lista completa de stock bajo en un solo bloque", async () => {
    vi.mocked(queryLowStock).mockResolvedValue({
      items: buildLowStockItems(15),
      total: 15,
      branchName: "Centro",
      branchId: 2,
      isCurrent: true,
    } as never);

    const first = await send("stock bajo en centro todos");
    expect(first.intent).toBe("STOCK_LOW");
    expect(first.replyText).toContain("Artículo 01");
    expect(first.replyText).toContain("Artículo 15");
  });

  it("disponibilidad de depósito pagina con 'ver más' y no trunca a 10", async () => {
    vi.mocked(queryDepositAvailability).mockResolvedValue({
      items: buildDepotItems(14),
      total: 14,
      branchName: "Centro",
      branchId: 2,
      isDepotCurrent: true,
    } as never);

    const first = await send("que productos faltan en centro pero hay en el deposito");
    expect(first.processed).toBe(true);
    expect(first.intent).toBe("DEPOSIT_AVAILABILITY");
    expect(first.replyText).toContain("Depósito 01");
    expect(first.replyText).not.toContain("Depósito 14");

    const second = await send("ver más");
    expect(second.intent).toBe("DEPOSIT_AVAILABILITY");
    expect(second.replyText).toContain("Depósito 11");
    expect(second.replyText).toContain("Depósito 14");
  });

  it("la consulta pide un universo amplio (no LIMIT 10) para que la paginación cubra todo", async () => {
    vi.mocked(queryLowStock).mockResolvedValue({
      items: [],
      total: 0,
      branchName: "Centro",
      branchId: 2,
      isCurrent: true,
    } as never);

    await send("stock bajo en centro");
    const [, , limit] = vi.mocked(queryLowStock).mock.calls[0];
    // El límite de consulta debe ser muy superior al tamaño de página:
    // la restricción de 10 era parte del defecto original.
    expect(limit).toBeGreaterThanOrEqual(100);
  });
});
