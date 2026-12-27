import { beforeEach, describe, expect, it, vi } from "vitest";
import { processIncomingMessage } from "./processor";
import { clearMemoryDeduplicationCache } from "./deduplication";
import { clearAllPaginatedLists, clearAllPendingClarifications } from "./context";
import { transcribeAudio } from "@/server/ai/openai";

vi.mock("@/server/db/client", () => ({
  query: vi.fn().mockRejectedValue(new Error("DB not configured in unit test")),
  withTransaction: vi.fn(),
}));

vi.mock("./queries", () => ({
  queryPeriodOverview: vi.fn().mockResolvedValue({}),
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
  transcribeAudio: vi.fn().mockResolvedValue("transcripción cualquiera"),
}));

describe("QA-004: audios de números no autorizados nunca consumen OpenAI", () => {
  let sentReplies: Array<{ to: string; text: string }> = [];

  const mockSend = vi.fn().mockImplementation(async (to: string, text: string) => {
    sentReplies.push({ to, text });
    return { success: true, messageId: "wamid.REPLY_SEC" };
  });

  beforeEach(() => {
    clearMemoryDeduplicationCache();
    clearAllPendingClarifications();
    clearAllPaginatedLists();
    sentReplies = [];
    vi.clearAllMocks();
  });

  it("un audio de un número NO autorizado se rechaza sin llamar a transcribeAudio", async () => {
    // Evidencia WA-SIM-03: un audio de número no autorizado invocaba transcribeAudio
    // (1 llamada paga a OpenAI) antes de rechazar. Cualquier desconocido podía gastar saldo.
    const result = await processIncomingMessage({
      messageId: "wamid.SEC_AUDIO_01",
      senderPhone: "5499999999999", // no está en la lista de autorizados
      textBody: "",
      audioBuffer: Buffer.from("fake-audio"),
      audioMimetype: "audio/ogg",
      configuredAllowedEnv: "5491112345678",
      sendMessageFn: mockSend,
    });

    expect(result.processed).toBe(true);
    expect(result.intent).toBe("UNAUTHORIZED");
    expect(vi.mocked(transcribeAudio)).not.toHaveBeenCalled();
  });

  it("un audio de un número autorizado sí se transcribe (el arreglo no rompe el flujo legítimo)", async () => {
    const result = await processIncomingMessage({
      messageId: "wamid.SEC_AUDIO_02",
      senderPhone: "5491112345678",
      textBody: "",
      audioBuffer: Buffer.from("fake-audio"),
      audioMimetype: "audio/ogg",
      configuredAllowedEnv: "5491112345678",
      sendMessageFn: mockSend,
    });

    expect(vi.mocked(transcribeAudio)).toHaveBeenCalledTimes(1);
    expect(result.processed).toBe(true);
    expect(result.intent).not.toBe("UNAUTHORIZED");
  });
});
