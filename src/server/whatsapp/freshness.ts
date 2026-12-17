export type FreshnessInput = {
  periodFrom: string;
  periodTo: string;
  lastMovementAt: string | null;
  lastReceivedAt: string | null;
  now?: Date;
};

function dayOf(iso: string | null): string | null {
  return iso ? iso.slice(0, 10) : null;
}

function fmtDateTime(iso: string): string {
  const d = iso.slice(0, 10).split("-").reverse().join("/");
  const t = iso.slice(11, 16);
  return t ? `${d} ${t} hs` : d;
}

export function buildFreshnessWarning(input: FreshnessInput): string | null {
  if (!input.lastMovementAt) {
    return "⚠️ No tengo movimientos sincronizados para esta sucursal, así que estos números no son confiables.";
  }

  const lastDay = dayOf(input.lastMovementAt);
  const NEWLINE = String.fromCharCode(10);
  const warnings: string[] = [];

  if (lastDay && lastDay < input.periodTo) {
    warnings.push(
      `⚠️ Ojo: no tengo datos sincronizados después del ${fmtDateTime(input.lastMovementAt)}. Si pediste días posteriores, los números pueden quedar en cero o incompletos — no significa que no se haya vendido. Cuando la PC del local vuelva a sincronizar, los datos aparecen.`
    );
  } else if (lastDay === input.periodTo && input.lastReceivedAt) {
    const now = input.now ?? new Date();
    const todayStr = now.toISOString().slice(0, 10);
    if (input.periodTo !== todayStr) return null;
    const ageMs = now.getTime() - new Date(input.lastReceivedAt).getTime();
    if (ageMs > 2 * 60 * 60 * 1000) {
      warnings.push(
        `⚠️ Ojo: la última sincronización llegó hace más de 2 horas (${fmtDateTime(input.lastMovementAt)}). Puede faltar lo más reciente.`
      );
    }
  }

  return warnings.length ? warnings.join(NEWLINE) : null;
}
