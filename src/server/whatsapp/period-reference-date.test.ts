import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({
  query: vi.fn().mockResolvedValue({ rows: [] }),
  withTransaction: vi.fn(),
}));

import { resolvePeriodFromText } from "./router";

describe("resolvePeriodFromText - fecha de referencia por defecto", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("'hoy' usa la fecha actual de Argentina, no una fecha fija", () => {
    // Lunes 14/12/2026 12:00 en Argentina (15:00 UTC)
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T15:00:00.000Z"));

    const result = resolvePeriodFromText("ventas de hoy");
    expect(result.period?.from).toBe("2026-12-14");
    expect(result.period?.to).toBe("2026-12-14");
  });

  it("de noche en Argentina sigue siendo 'hoy' aunque en UTC ya sea mañana", () => {
    // 15/12/2026 02:00 UTC = 14/12/2026 23:00 en Argentina
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T02:00:00.000Z"));

    const result = resolvePeriodFromText("ventas de hoy");
    expect(result.period?.from).toBe("2026-12-14");
  });

  it("'ayer' se calcula desde la fecha actual de Argentina", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T15:00:00.000Z"));

    const result = resolvePeriodFromText("ventas de ayer");
    expect(result.period?.from).toBe("2026-12-13");
  });

  it("respeta una fecha de referencia explícita cuando se pasa", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T15:00:00.000Z"));

    const result = resolvePeriodFromText("ventas de hoy", new Date("2026-10-18T12:00:00.000Z"));
    expect(result.period?.from).toBe("2026-10-18");
  });
});
