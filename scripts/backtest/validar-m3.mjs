// Compara el weekly_demand que produce la consulta SQL M3 en producción (solo lectura)
// contra el M3 calculado por el simulador local para las mismas fechas y productos.
import {
  loadSales, formulaActual, actualForwardDemand, forwardCoverage, weeklySeries,
  weeksBetween, isoDate, addDays, COVERAGE_DAYS, DAYS_IN_WEEK,
} from "./lib.mjs";
import fs from "node:fs";

const dir = new URL("./data/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { sales } = loadSales(dir + "ventas-semanales.csv");
const sqlData = JSON.parse(fs.readFileSync(dir + "sql-m3.json", "utf8"));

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
function trendFactor(seriesByWeek, windows) {
  const curWeeks = weeksBetween(windows.from, windows.to);
  const lyRecent = curWeeks.map((wk) => isoDate(addDays(new Date(wk + "T00:00:00Z"), -364)));
  const curSum = weeklySeries(seriesByWeek, curWeeks).reduce((a, b) => a + b, 0);
  const lySum = weeklySeries(seriesByWeek, lyRecent).reduce((a, b) => a + b, 0);
  if (lySum > 0 && curSum > 0) return Math.min(2, Math.max(0.5, curSum / lySum));
  if (lySum > 0 && curSum === 0) return 0.5;
  return 1;
}
function m3demand(seriesByWeek, planningDate) {
  const act = formulaActual(seriesByWeek, planningDate);
  const base = seasonalBase(seriesByWeek, planningDate);
  if (base === null) return act.weeklyDemand;
  return (act.weeklyDemand + base * trendFactor(seriesByWeek, act.windows)) / 2;
}

const branch = sales.get(2);
for (const [pd, rows] of Object.entries(sqlData)) {
  let exactos = 0, cercanos = 0, diferentes = 0, sinDatos = 0;
  const ejemplos = [];
  for (const row of rows) {
    const seriesByWeek = branch.get(row.art);
    if (!seriesByWeek) { sinDatos++; continue; }
    const esperado = m3demand(seriesByWeek, pd);
    const diff = Math.abs(esperado - row.demanda);
    const rel = esperado > 0 ? diff / esperado : diff;
    if (diff < 0.001) exactos++;
    else if (rel < 0.05 || diff < 0.5) cercanos++;
    else {
      diferentes++;
      if (ejemplos.length < 6) ejemplos.push(`art ${row.art}: sql=${row.demanda.toFixed(2)} simulador=${esperado.toFixed(2)}`);
    }
  }
  console.log(`\n${pd}: exactos=${exactos} cercanos=${cercanos} diferentes=${diferentes} sinDatosEnSimulador=${sinDatos} de ${rows.length}`);
  ejemplos.forEach((e) => console.log("  -", e));
}
