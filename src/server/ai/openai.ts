/**
 * Capa de IA (OpenAI) para el bot de WhatsApp.
 * La IA interpreta mensajes y transcribe audios; NUNCA calcula números:
 * los datos siempre salen de las consultas determinísticas del sistema.
 * Se activa solo si OPENAI_API_KEY está configurada.
 */

export function isOpenAiConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

type OpenAiClient = {
  audio: { transcriptions: { create: (args: Record<string, unknown>) => Promise<{ text: string }> } };
  chat: { completions: { create: (args: Record<string, unknown>) => Promise<{ choices: Array<{ message?: { content?: string | null } }> }> } };
};

let clientPromise: Promise<OpenAiClient> | null = null;

async function getClient(): Promise<OpenAiClient | null> {
  if (!isOpenAiConfigured()) return null;
  if (!clientPromise) {
    clientPromise = import("openai").then((mod) => {
      const OpenAI = mod.default;
      return new OpenAI({ apiKey: process.env.OPENAI_API_KEY }) as unknown as OpenAiClient;
    });
  }
  return clientPromise;
}

/** Transcribe un audio de WhatsApp (opus/ogg/mp3) a texto usando Whisper. */
export async function transcribeAudio(audio: Buffer, mimetype: string): Promise<string | null> {
  const client = await getClient();
  if (!client) return null;
  try {
    const ext = mimetype.includes("ogg") || mimetype.includes("opus") ? "ogg" : mimetype.includes("mp3") ? "mp3" : mimetype.includes("m4a") || mimetype.includes("mp4") ? "m4a" : "ogg";
    const file = new File([new Uint8Array(audio)], `audio.${ext}`, { type: mimetype });
    const result = await client.audio.transcriptions.create({
      file,
      model: "whisper-1",
      language: "es",
      prompt: "Consultas de un kiosco mayorista argentino: stock, ventas, pedidos, reposición, sucursales Centro, Jardín y Depósito. Marcas y productos frecuentes: Baggio, jugos Baggio, aceite de oliva La Posta, Arcor, Marlboro. Preguntas como: por qué me sugiere cinco bultos de Baggio en Centro.",
    });
    const text = result.text?.trim();
    return text || null;
  } catch (error) {
    console.error("[AI] Error transcribiendo audio", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export type AiInterpretedIntent = {
  intent: string;
  productSearch?: string;
  mentionedQuantity?: number;
  branch?: "CENTRO" | "JARDIN" | "DEPOSITO" | "ALL";
  period?: "today" | "yesterday" | "this_week" | "this_month" | "last_month";
  wantsExcel?: boolean;
  orderNumber?: number;
  supplierSearch?: string;
  rubroSearch?: string;
};

const INTENT_LIST = `STOCK_PRODUCT (stock de un producto), STOCK_LOW (productos con poco stock), DEPOSIT_AVAILABILITY (si el depósito tiene un producto), INVENTORY_REPORT (inventario completo), INVENTORY_EXCEL (inventario en excel), REPLENISHMENT (sugerencias de reposición/pedido semanal), REPLENISHMENT_EXCEL (pedido en excel), EXPLAIN_SUGGESTION (por qué el sistema sugiere pedir cierta cantidad de un producto, con qué lógica, de dónde sale el número), ORDERS_RECENT (últimos pedidos), ORDER_DETAIL (detalle de un pedido), ORDERS_PENDING (pedidos pendientes), SUPPLIER_PRODUCTS (productos de un proveedor), PRODUCT_SUPPLIER (proveedor de un producto), METRICS_SUMMARY (ventas/resumen de un período), METRICS_COMPARISON (comparar períodos), METRICS_TOP_PRODUCTS (productos más vendidos), SYSTEM_HEALTH (estado del sistema/sincronización), NEXT_DELIVERY (próxima entrega), HELP (ayuda), GREETING (saludo), PURCHASE_QUERY (consulta de compra a proveedor)`;

/**
 * Interpreta un mensaje en lenguaje natural (incluso mal escrito, con modismos o
 * transcrito de audio) y devuelve la intención estructurada del dominio del bot.
 * Devuelve null si no se puede interpretar o la IA no está disponible.
 */
export async function interpretMessage(text: string, referenceDate: string): Promise<AiInterpretedIntent | null> {
  const client = await getClient();
  if (!client) return null;
  try {
    const response = await client.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0,
      max_tokens: 250,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            `Sos el intérprete de un bot de WhatsApp de un kiosco mayorista argentino (sucursales: Centro, Jardín, Depósito). ` +
            `La fecha de hoy es ${referenceDate}. Interpretás el mensaje del usuario y devolvés SOLO un JSON con esta forma: ` +
            `{"intent": "<INTENT>", "productSearch": "<texto del producto tal cual>", "mentionedQuantity": num, "branch": "CENTRO|JARDIN|DEPOSITO|ALL", ` +
            `"period": "today|yesterday|this_week|this_month|last_month", "wantsExcel": bool, "orderNumber": num, "supplierSearch": str, "rubroSearch": str} ` +
            `(incluí solo los campos que aplican). Intents válidos: ${INTENT_LIST}. ` +
            `Reglas: si pregunta por qué se sugiere pedir algo, con qué lógica o de dónde sale un número sugerido, es EXPLAIN_SUGGESTION. ` +
            `Si no menciona sucursal, no incluyas branch. Si no entendés nada relacionado con el negocio, devolvé {"intent":"UNKNOWN"}.`,
        },
        { role: "user", content: text },
      ],
    });
    const raw = response.choices[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AiInterpretedIntent;
    if (!parsed || typeof parsed.intent !== "string") return null;
    return parsed;
  } catch (error) {
    console.error("[AI] Error interpretando mensaje", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
