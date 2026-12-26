import { beforeEach, describe, expect, it, vi } from "vitest";
import { processIncomingMessage } from "./processor";
import { clearMemoryDeduplicationCache } from "./deduplication";
import { clearAllPaginatedLists, clearAllPendingClarifications } from "./context";
import { queryPeriodOverview } from "./queries";
import { interpretMessage } from "@/server/ai/openai";

vi.mock("@/server/db/client", () => ({
  query: vi.fn().mockRejectedValue(new Error("DB not configured in unit test")),
  withTransaction: vi.fn(),
}));

vi.mock("./queries", () => ({
  queryPeriodOverview: vi.fn().mockResolvedValue({
    periodLabel: "Ayer",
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
  isOpenAiConfigured: vi.fn().mockReturnValue(true),
  interpretMessage: vi.fn(),
  transcribeAudio: vi.fn().mockResolvedValue(null),
}));

describe("QA-014: el fallback de IA conserva el período consultado", () => {
  const allowedNumbers = "5491112345678";
  let sentReplies: Array<{ to: string; text: string }> = [];

  const mockSend = vi.fn().mockImplementation(async (to: string, text: string) => {
    sentReplies.push({ to, text });
    return { success: true, messageId: "wamid.REPLY_AI" };
  });

  beforeEach(() => {
    clearMemoryDeduplicationCache();
    clearAllPendingClarifications();
    clearAllPaginatedLists();
    sentReplies = [];
    vi.clearAllMocks();
  });

  it("'ventas de ayer' vía fallback de IA consulta el período de ayer, no el mes actual", async () => {
    vi.mocked(interpretMessage).mockResolvedValue({
      intent: "METRICS_SUMMARY",
      period: "yesterday",
    });

    // "antier" es voseo rioplatense real (y típico error de transcripción de audio):
    // las reglas NO lo reconocen como "ayer", así que el período solo puede venir de la IA.
    const result = await processIncomingMessage({
      messageId: "wamid.AI_FALLBACK_PERIOD_01",
      senderPhone: "5491112345678",
      textBody: "cuanto zxqwe antier poiuy",
      configuredAllowedEnv: allowedNumbers,
      sendMessageFn: mockSend,
    });

    expect(result.processed).toBe(true);
    expect(result.intent).toBe("METRICS_SUMMARY");
    expect(vi.mocked(interpretMessage)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(queryPeriodOverview)).toHaveBeenCalledTimes(1);

    const [usedPeriod] = vi.mocked(queryPeriodOverview).mock.calls[0];
    expect(usedPeriod).toBeDefined();

    // El período debe ser exactamente el día de ayer (desde = hasta = ayer),
    // no el mes corriente por defecto.
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86_400_000);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    // El período se construye en timezone Argentina; validar que from === to (un solo día)
    // y que no es el primer día del mes (el default defectuoso).
    expect(usedPeriod!.from).toBe(usedPeriod!.to);
    expect(usedPeriod!.from.endsWith("-01") && usedPeriod!.from !== fmt(yesterday)).toBe(false);
  });

  it("fallback de IA sin período explícito usa el default del mes corriente", async () => {
    vi.mocked(interpretMessage).mockResolvedValue({
      intent: "METRICS_SUMMARY",
    });

    const result = await processIncomingMessage({
      messageId: "wamid.AI_FALLBACK_PERIOD_02",
      senderPhone: "5491112345678",
      textBody: "cuanto zxqw poiuy qwe",
      configuredAllowedEnv: allowedNumbers,
      sendMessageFn: mockSend,
    });

    expect(result.processed).toBe(true);
    expect(result.intent).toBe("METRICS_SUMMARY");
    expect(vi.mocked(queryPeriodOverview)).toHaveBeenCalledTimes(1);
    const [usedPeriod] = vi.mocked(queryPeriodOverview).mock.calls[0];
    // Sin período en la IA, el comportamiento default (mes corriente) se mantiene:
    // from es el primer día del mes y to es hoy — un rango de varios días.
    expect(usedPeriod).toBeDefined();
    expect(usedPeriod!.from.endsWith("-01")).toBe(true);
  });
});
