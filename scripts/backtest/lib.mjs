// Librería del simulador de reposición (fase 2: estacionalidad).
// Replica la fórmula actual de weekly-replenishment.ts y define candidatas estacionales.
// Sin dependencias: corre con node plano sobre el CSV extraído de producción (solo lectura).

import fs from "node:fs";

export const COVERAGE_DAYS = 10;
export const DAYS_IN_WEEK = 7;
export const WINDOW_WEEKS = 6;

/** Mediana continua igual que percentile_cont(0.5) de Postgres: interpola entre posiciones. */
export function percentileCont5(values) {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const pos = (v.length - 1) * 0.5;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return v[lo];
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

/** Lunes (inicio de semana ISO, como date_trunc('week', ...) de Postgres) de la fecha dada. */
export function weekStart(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dow = d.getUTCDay(); // 0=domingo..6=sábado
  const diff = dow === 0 ? 6 : dow - 1; // lunes=0
  d.setUTCDate(d.getUTCDate() - diff);
  return d;
}

export function addDays(date, days) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Ventanas de análisis exactamente como el SQL:
 * - actual: [lunesSemanaPlanif - 6sem, lunesSemanaPlanif)
 * - yoy: mismo cálculo sobre (planningDate - 1 año)
 */
export function analysisWindows(planningDateStr) {
  const pd = new Date(planningDateStr + "T00:00:00Z");
  const monday = weekStart(pd);
  const fromDate = addDays(monday, -7 * WINDOW_WEEKS);
  const toDate = monday;

  const yoyRef = new Date(pd.getTime());
  yoyRef.setUTCFullYear(yoyRef.getUTCFullYear() - 1);
  const yoyMonday = weekStart(yoyRef);
  const yoyFromDate = addDays(yoyMonday, -7 * WINDOW_WEEKS);
  const yoyToDate = yoyMonday;

  return {
    from: isoDate(fromDate),
    to: isoDate(toDate),
    yoyFrom: isoDate(yoyFromDate),
    yoyTo: isoDate(yoyToDate),
  };
}

/** Lista de lunes semanales [from, to) como strings ISO. */
export function weeksBetween(from, to) {
  const out = [];
  let d = new Date(from + "T00:00:00Z");
  const end = new Date(to + "T00:00:00Z");
  while (d < end) {
    out.push(isoDate(d));
    d = addDays(d, 7);
  }
  return out;
}

/**
 * Carga el CSV a una estructura indexada:
 * sales[branch][art] = Map(semanaISO -> qty)
 */
export function loadSales(csvPath) {
  const raw = fs.readFileSync(csvPath, "utf8").split("\n");
  const sales = new Map(); // branch -> Map(art -> Map(week -> qty))
  const weekSet = new Set();
  for (let i = 1; i < raw.length; i++) {
    const line = raw[i];
    if (!line) continue;
    const [branch, art, semana, qty] = line.split(",");
    const b = Number(branch);
    const a = Number(art);
    const q = Number(qty);
    if (!sales.has(b)) sales.set(b, new Map());
    const byArt = sales.get(b);
    if (!byArt.has(a)) byArt.set(a, new Map());
    byArt.get(a).set(semana, q);
    weekSet.add(semana);
  }
  return { sales, weeks: [...weekSet].sort() };
}

/** Cantidades semanales de un producto en una lista de semanas (0 donde no hay venta). */
export function weeklySeries(byArtMap, weeks) {
  return weeks.map((w) => byArtMap.get(w) ?? 0);
}

function statsForWindow(series) {
  const positive = series.filter((q) => q > 0);
  return {
    activeWeeks: positive.length,
    median: percentileCont5(series),
    avg: series.reduce((a, b) => a + b, 0) / series.length,
    max: Math.max(...series),
    min: Math.min(...series),
  };
}

/**
 * FÓRMULA ACTUAL (réplica de weekly-replenishment.ts):
 * demanda semanal = max(mediana ventana actual, mediana ventana retrospectiva año pasado).
 * La tupla completa (active_weeks, promedios) se toma de la ventana ganadora.
 * Devuelve null si el producto no existe en los datos.
 */
export function formulaActual(seriesByWeek, planningDate) {
  const w = analysisWindows(planningDate);
  const curWeeks = weeksBetween(w.from, w.to);
  const yoyWeeks = weeksBetween(w.yoyFrom, w.yoyTo);
  const cur = statsForWindow(weeklySeries(seriesByWeek, curWeeks));
  const yoy = statsForWindow(weeklySeries(seriesByWeek, yoyWeeks));
  const yoyWins = (yoy.median ?? 0) > cur.median;
  return {
    weeklyDemand: Math.max(cur.median, yoy.median ?? 0),
    activeWeeks: yoyWins ? yoy.activeWeeks : cur.activeWeeks,
    winningWindow: yoyWins ? "yoy" : "cur",
    curMedian: cur.median,
    yoyMedian: yoy.median,
    curAvg: cur.avg,
    windows: w,
  };
}

/**
 * Ventana futura a cubrir: los COVERAGE_DAYS siguientes a la fecha de planificación,
 * expresada como las semanas que toca (para mapear contra datos semanales).
 * Devuelve las semanas (lunes ISO) intersectadas y cuántos días de los 10 caen en cada una.
 */
export function forwardCoverage(planningDateStr) {
  const pd = new Date(planningDateStr + "T00:00:00Z");
  const days = [];
  for (let i = 0; i < COVERAGE_DAYS; i++) days.push(addDays(pd, i));
  const byWeek = new Map();
  for (const d of days) {
    const w = isoDate(weekStart(d));
    byWeek.set(w, (byWeek.get(w) ?? 0) + 1);
  }
  return byWeek; // Map(semanaISO -> días de cobertura en esa semana, suman 10)
}

/** Ventas reales en los 10 días desde planningDate, prorrateadas desde datos semanales (qty/7 por día). */
export function actualForwardDemand(seriesByWeek, planningDate) {
  const cov = forwardCoverage(planningDate);
  let total = 0;
  let weeksCovered = 0;
  for (const [week, days] of cov) {
    const qty = seriesByWeek.get(week);
    if (qty !== undefined) {
      total += (qty / DAYS_IN_WEEK) * days;
      weeksCovered++;
    }
  }
  return { demand: total, weeksCovered, weeksTotal: cov.size };
}

/**
 * CANDIDATA ESTACIONAL M1: mira las mismas semanas futuras del año pasado.
 * - Toma las semanas de cobertura futura (las que queremos predecir) corridas 52 semanas atrás.
 * - Estima la demanda de esas semanas con la mediana semanal del año pasado en esas semanas.
 * - Escala por tendencia: ventas recientes 6 semanas este año vs. las mismas 6 semanas el año pasado,
 *   acotada a [0.5, 2.0] para que un quiebre puntual no explote la predicción.
 * - Si no hay datos del año pasado, cae a la fórmula actual.
 */
export function formulaEstacionalM1(seriesByWeek, planningDate, { trendClamp = [0.5, 2.0] } = {}) {
  const actual = formulaActual(seriesByWeek, planningDate);
  const pd = new Date(planningDateStrOrNull(planningDate) + "T00:00:00Z");

  // semanas futuras a cubrir y sus equivalentes hace 52 semanas
  const cov = forwardCoverage(planningDate);
  const futureWeeks = [...cov.keys()];
  const lastYearWeeks = futureWeeks.map((w) => {
    const d = new Date(w + "T00:00:00Z");
    return isoDate(addDays(d, -364)); // 52*7 = 364 días, mismo día de semana
  });

  const lySeries = weeklySeries(seriesByWeek, lastYearWeeks);
  const hasLyData = lySeries.some((q) => q > 0);
  if (!hasLyData) {
    return { ...actual, model: "M1-fallback-actual", weeklyDemand: actual.weeklyDemand };
  }

  // demanda semanal esperada según el año pasado: promedio ponderado por días de cobertura de cada semana
  let weighted = 0;
  let totalDays = 0;
  futureWeeks.forEach((w, i) => {
    const days = cov.get(w);
    weighted += lySeries[i] * days;
    totalDays += days;
  });
  const seasonalWeekly = weighted / totalDays;

  // factor de tendencia: últimas 6 semanas vs. mismas 6 semanas del año pasado
  const w = actual.windows;
  const curWeeks = weeksBetween(w.from, w.to);
  const lyRecentWeeks = curWeeks.map((wk) => isoDate(addDays(new Date(wk + "T00:00:00Z"), -364)));
  const curSum = weeklySeries(seriesByWeek, curWeeks).reduce((a, b) => a + b, 0);
  const lySum = weeklySeries(seriesByWeek, lyRecentWeeks).reduce((a, b) => a + b, 0);
  let trend = 1;
  if (lySum > 0 && curSum > 0) {
    trend = Math.min(trendClamp[1], Math.max(trendClamp[0], curSum / lySum));
  } else if (lySum > 0 && curSum === 0) {
    trend = trendClamp[0]; // el producto dejó de venderse este año
  }

  return {
    ...actual,
    model: "M1",
    weeklyDemand: seasonalWeekly * trend,
    seasonalWeekly,
    trend,
  };
}

function planningDateStrOrNull(pd) {
  return typeof pd === "string" ? pd : isoDate(pd);
}

/** Genera sábados de planificación entre dos fechas ISO (inclusive). */
export function planningSaturdays(fromIso, toIso) {
  const out = [];
  let d = new Date(fromIso + "T00:00:00Z");
  const end = new Date(toIso + "T00:00:00Z");
  while (d.getUTCDay() !== 6) d = addDays(d, 1);
  while (d <= end) {
    out.push(isoDate(d));
    d = addDays(d, 7);
  }
  return out;
}
