// Iteración de variantes de la fórmula estacional.
import {
  loadSales, formulaActual, formulaEstacionalM1, actualForwardDemand,
  planningSaturdays, weeksBetween, forwardCoverage, weeklySeries, analysisWindows,
  COVERAGE_DAYS, DAYS_IN_WEEK, isoDate, addDays,
} from "./lib.mjs";

const CSV = new URL("./data/ventas-semanales.csv", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { sales } = loadSales(CSV);
const saturdays = planningSaturdays("2025-03-01", "2026-11-28");
const SCALE = COVERAGE_DAYS / DAYS_IN_WEEK;

// piezas reutilizables de M1
function seasonalBase(seriesByWeek, planningDate) {
  const cov = forwardCoverage(planningDate);
  const futureWeeks = [...cov.keys()];
  const lastYearWeeks = futureWeeks.map((w) => isoDate(addDays(new Date(w + "T00:00:00Z"), -364)));
  const lySeries = weeklySeries(seriesByWeek, lastYearWeeks);
  if (!lySeries.some((q) => q > 0)) return null;
  let weighted = 0, totalDays = 0;
  futureWeeks.forEach((w, i) => { weighted += lySeries[i] * cov.get(w); totalDays += cov.get(w); });
  return weighted / totalDays;
}
function trendFactor(seriesByWeek, windows, clamp) {
  const curWeeks = weeksBetween(windows.from, windows.to);
  const lyRecent = curWeeks.map((wk) => isoDate(addDays(new Date(wk + "T00:00:00Z"), -364)));
  const curSum = weeklySeries(seriesByWeek, curWeeks).reduce((a, b) => a + b, 0);
  const lySum = weeklySeries(seriesByWeek, lyRecent).reduce((a, b) => a + b, 0);
  if (lySum > 0 && curSum > 0) return Math.min(clamp[1], Math.max(clamp[0], curSum / lySum));
  if (lySum > 0 && curSum === 0) return clamp[0];
  return 1;
}
function mkSeasonal(seriesByWeek, planningDate, { clamp = [0.5, 2], shrink = 0 } = {}) {
  const base = seasonalBase(seriesByWeek, planningDate);
  const actual = formulaActual(seriesByWeek, planningDate);
  if (base === null) return { weeklyDemand: actual.weeklyDemand, fallback: true };
  let t = trendFactor(seriesByWeek, actual.windows, clamp);
  if (shrink > 0) t = 1 + (t - 1) * shrink;
  return { weeklyDemand: base * t, fallback: false, base, trend: t };
}

const variants = {
  actual: (s, p) => ({ weeklyDemand: formulaActual(s, p).weeklyDemand }),
  M1_tendencia: (s, p) => mkSeasonal(s, p),
  M2_tendenciaSuavizada: (s, p) => mkSeasonal(s, p, { shrink: 0.5 }),
  M3_mezcla50: (s, p) => {
    const m1 = mkSeasonal(s, p);
    const act = formulaActual(s, p).weeklyDemand;
    return { weeklyDemand: m1.fallback ? act : (m1.weeklyDemand + act) / 2 };
  },
  M4_maxEstacionalActual: (s, p) => {
    const m1 = mkSeasonal(s, p);
    const act = formulaActual(s, p).weeklyDemand;
    return { weeklyDemand: Math.max(m1.weeklyDemand, act) };
  },
};

function newAcc() { return { obs: 0, real: 0, pred: 0, faltante: 0, sobrante: 0 }; }
function add(a, pred, actual) {
  a.obs++; a.real += actual; a.pred += pred;
  if (actual > pred) a.faltante += actual - pred; else a.sobrante += pred - actual;
}
function row(name, a) {
  return {
    modelo: name,
    "uds reales": Math.round(a.real),
    "uds predichas": Math.round(a.pred),
    "pred/real": (a.pred / a.real).toFixed(2),
    faltante: Math.round(a.faltante),
    sobrante: Math.round(a.sobrante),
    "error total": Math.round(a.faltante + a.sobrante),
    "err/real": ((a.faltante + a.sobrante) / a.real).toFixed(2),
  };
}

// acumulado de ambas sucursales, solo productos de alto volumen
const accs = {};
for (const v of Object.keys(variants)) accs[v] = newAcc();
// y por mes calendario para ver el efecto estacional
const byMonth = {};
for (const v of Object.keys(variants)) byMonth[v] = {};

for (const branch of [2, 3]) {
  for (const [art, seriesByWeek] of sales.get(branch)) {
    let vol = 0;
    for (const q of seriesByWeek.values()) vol += q;
    if (vol < 300) continue;
    for (const sat of saturdays) {
      const truth = actualForwardDemand(seriesByWeek, sat);
      if (truth.weeksCovered < truth.weeksTotal) continue;
      const actual = truth.demand;
      const month = sat.slice(0, 7);
      for (const [name, fn] of Object.entries(variants)) {
        const pred = fn(seriesByWeek, sat).weeklyDemand * SCALE;
        add(accs[name], pred, actual);
        if (!byMonth[name][month]) byMonth[name][month] = newAcc();
        add(byMonth[name][month], pred, actual);
      }
    }
  }
}

console.log("=== COMPARACIÓN DE VARIANTES (ambas sucursales, productos de alto volumen) ===");
console.table(Object.entries(accs).map(([n, a]) => row(n, a)));

console.log("\n=== sesgo pred/real por mes (actual vs M2) — mes de la fecha de planificación ===");
const months = Object.keys(byMonth.actual).sort();
console.table(months.map((m) => ({
  mes: m,
  actual: (byMonth.actual[m].pred / byMonth.actual[m].real).toFixed(2),
  M2: (byMonth.M2_tendenciaSuavizada[m].pred / byMonth.M2_tendenciaSuavizada[m].real).toFixed(2),
  M1: (byMonth.M1_tendencia[m].pred / byMonth.M1_tendencia[m].real).toFixed(2),
})));
