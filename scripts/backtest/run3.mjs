// Análisis final: win-rate mano a mano + ejemplo chocolates por mes.
import {
  loadSales, formulaActual, actualForwardDemand, planningSaturdays,
  forwardCoverage, weeklySeries, weeksBetween, isoDate, addDays,
  COVERAGE_DAYS, DAYS_IN_WEEK,
} from "./lib.mjs";
import fs from "node:fs";

const dir = new URL("./data/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { sales } = loadSales(dir + "ventas-semanales.csv");
const saturdays = planningSaturdays("2025-03-01", "2026-11-28");
const SCALE = COVERAGE_DAYS / DAYS_IN_WEEK;

// descripciones
const descs = new Map();
for (const line of fs.readFileSync(dir + "productos.csv", "utf8").split("\n").slice(1)) {
  const m = line.match(/^(\d+),(\d+),"(.*)",(.*)$/);
  if (m) descs.set(`${m[1]}:${m[2]}`, m[3]);
}

function seasonalBase(seriesByWeek, planningDate) {
  const cov = forwardCoverage(planningDate);
  const futureWeeks = [...cov.keys()];
  const lyWeeks = futureWeeks.map((w) => isoDate(addDays(new Date(w + "T00:00:00Z"), -364)));
  const lySeries = weeklySeries(seriesByWeek, lyWeeks);
  if (!lySeries.some((q) => q > 0)) return null;
  let weighted = 0, totalDays = 0;
  futureWeeks.forEach((w, i) => { weighted += lySeries[i] * cov.get(w); totalDays += cov.get(w); });
  return weighted / totalDays;
}
function trendFactor(seriesByWeek, windows, clamp = [0.5, 2]) {
  const curWeeks = weeksBetween(windows.from, windows.to);
  const lyRecent = curWeeks.map((wk) => isoDate(addDays(new Date(wk + "T00:00:00Z"), -364)));
  const curSum = weeklySeries(seriesByWeek, curWeeks).reduce((a, b) => a + b, 0);
  const lySum = weeklySeries(seriesByWeek, lyRecent).reduce((a, b) => a + b, 0);
  if (lySum > 0 && curSum > 0) return Math.min(clamp[1], Math.max(clamp[0], curSum / lySum));
  if (lySum > 0 && curSum === 0) return clamp[0];
  return 1;
}
function m1(seriesByWeek, planningDate) {
  const base = seasonalBase(seriesByWeek, planningDate);
  const act = formulaActual(seriesByWeek, planningDate);
  if (base === null) return act.weeklyDemand;
  return base * trendFactor(seriesByWeek, act.windows);
}
function m3(seriesByWeek, planningDate) {
  return (m1(seriesByWeek, planningDate) + formulaActual(seriesByWeek, planningDate).weeklyDemand) / 2;
}

// win-rate: ¿en cuántas observaciones cada modelo está más cerca de la verdad?
let wins = { actual: 0, m1: 0, m3: 0, empates: 0 };
let total = 0;

// chocolates: productos con CHOC en la descripción o marcas típicas
const esChocolate = (d) => d && /CHOC|BON O BON|BLOCK|COFLER|HAMLET|SHOT|BONBON|TOBLERONE|FELFORT/.test(d.toUpperCase());
const chocMonthly = {}; // mes -> {real, actual, m1, m3}

for (const branch of [2, 3]) {
  for (const [art, seriesByWeek] of sales.get(branch)) {
    let vol = 0;
    for (const q of seriesByWeek.values()) vol += q;
    if (vol < 300) continue;
    const esChoc = esChocolate(descs.get(`${branch}:${art}`));
    for (const sat of saturdays) {
      const truth = actualForwardDemand(seriesByWeek, sat);
      if (truth.weeksCovered < truth.weeksTotal) continue;
      const real = truth.demand;
      const pa = formulaActual(seriesByWeek, sat).weeklyDemand * SCALE;
      const p1 = m1(seriesByWeek, sat) * SCALE;
      const p3 = m3(seriesByWeek, sat) * SCALE;
      const errA = Math.abs(pa - real), err1 = Math.abs(p1 - real), err3 = Math.abs(p3 - real);
      const best = Math.min(errA, err1, err3);
      total++;
      if (errA === best && err1 === best && err3 === best) wins.empates++;
      else {
        if (errA === best) wins.actual++;
        if (err1 === best) wins.m1++;
        if (err3 === best) wins.m3++;
      }
      if (esChoc) {
        const month = sat.slice(5, 7);
        if (!chocMonthly[month]) chocMonthly[month] = { real: 0, actual: 0, m1: 0, m3: 0 };
        chocMonthly[month].real += real;
        chocMonthly[month].actual += pa;
        chocMonthly[month].m1 += p1;
        chocMonthly[month].m3 += p3;
      }
    }
  }
}

console.log("=== WIN-RATE: ¿qué modelo estuvo más cerca de la verdad en cada observación? ===");
console.table([{ modelo: "actual", victorias: wins.actual, "%": (100 * wins.actual / total).toFixed(1) },
  { modelo: "M1 estacional", victorias: wins.m1, "%": (100 * wins.m1 / total).toFixed(1) },
  { modelo: "M3 mezcla", victorias: wins.m3, "%": (100 * wins.m3 / total).toFixed(1) },
  { modelo: "empates triples", victorias: wins.empates, "%": (100 * wins.empates / total).toFixed(1) }]);

console.log("\n=== CHOCOLATES: predicho vs real por mes de planificación (uds agregadas) ===");
console.log("(cómo leerlo: en julio la demanda real es el pico; un buen modelo debe seguir la subida Y la bajada)");
console.table(Object.keys(chocMonthly).sort().map((m) => ({
  mes: m,
  real: Math.round(chocMonthly[m].real),
  actual: Math.round(chocMonthly[m].actual),
  "actual/real": (chocMonthly[m].actual / chocMonthly[m].real).toFixed(2),
  M1: Math.round(chocMonthly[m].m1),
  "M1/real": (chocMonthly[m].m1 / chocMonthly[m].real).toFixed(2),
  M3: Math.round(chocMonthly[m].m3),
  "M3/real": (chocMonthly[m].m3 / chocMonthly[m].real).toFixed(2),
})));
