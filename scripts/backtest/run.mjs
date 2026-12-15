// Simulación: fórmula actual vs. estacional, contra ventas reales de producción.
// Uso: node scripts/backtest/run.mjs
import {
  loadSales,
  formulaActual,
  formulaEstacionalM1,
  actualForwardDemand,
  planningSaturdays,
  COVERAGE_DAYS,
  DAYS_IN_WEEK,
} from "./lib.mjs";

const CSV = new URL("./data/ventas-semanales.csv", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { sales, weeks } = loadSales(CSV);

console.log(`Datos: ${[...sales.keys()].map((b) => `sucursal ${b}: ${sales.get(b).size} productos`).join(", ")}`);
console.log(`Semanas disponibles: ${weeks[0]} a ${weeks[weeks.length - 1]}`);

// Sábados de planificación evaluables: necesitamos historia de 6 semanas + año anterior (desde mar/2025)
// y 10 días de verdad futura (hasta la última semana con datos completos).
const lastWeek = weeks[weeks.length - 1];
const saturdays = planningSaturdays("2025-03-01", "2026-11-28");
console.log(`Sábados de planificación evaluados: ${saturdays.length} (${saturdays[0]} a ${saturdays[saturdays.length - 1]})\n`);

// acumuladores por modelo
function newAcc() {
  return {
    obs: 0,
    actualUnits: 0,
    predUnits: 0,
    faltante: 0, // unidades que faltaron (actual > predicción)
    sobrante: 0, // unidades que sobraron (predicción > actual)
    absErr: 0,
    obsConVentaReal: 0,
    aciertosCero: 0, // obs donde ambos eran ~0
  };
}

const models = {
  actual: { fn: (s, p) => formulaActual(s, p), acc: newAcc(), accVol: newAcc() },
  estacional: { fn: (s, p) => formulaEstacionalM1(s, p), acc: newAcc(), accVol: newAcc() },
  estacionalSinTendencia: {
    fn: (s, p) => {
      const r = formulaEstacionalM1(s, p);
      // variante: estacional pura, sin factor de tendencia
      if (r.model === "M1") return { ...r, weeklyDemand: r.seasonalWeekly };
      return r;
    },
    acc: newAcc(),
    accVol: newAcc(),
  },
};

// volumen anual por producto/sucursal para segmentar top productos
function annualVolume(seriesByWeek) {
  let total = 0;
  for (const q of seriesByWeek.values()) total += q;
  return total;
}

const SCALE = COVERAGE_DAYS / DAYS_IN_WEEK; // 10/7 — objetivo de cobertura en semanas

for (const branch of [2, 3]) {
  const byBranch = sales.get(branch);
  if (!byBranch) continue;

  for (const model of Object.values(models)) {
    model.acc = newAcc();
    model.accVol = newAcc();
  }

  for (const [art, seriesByWeek] of byBranch) {
    const vol = annualVolume(seriesByWeek);
    if (vol < 10) continue; // productos casi sin movimiento no aportan al análisis

    for (const sat of saturdays) {
      const truth = actualForwardDemand(seriesByWeek, sat);
      // solo evaluar donde la ventana futura completa tiene datos
      if (truth.weeksCovered < truth.weeksTotal) continue;
      const actual = truth.demand;

      for (const model of Object.values(models)) {
        const pred = model.fn(seriesByWeek, sat);
        const predUnits = pred.weeklyDemand * SCALE;

        // regla de la fórmula actual: sin historial suficiente no sugiere nada.
        // para comparación justa, la demanda predicha se evalúa tal cual sale del modelo.
        const acc = vol >= 300 ? model.accVol : model.acc; // top por volumen vs resto
        for (const a of [model.acc, acc]) {
          a.obs++;
          a.actualUnits += actual;
          a.predUnits += predUnits;
          a.absErr += Math.abs(predUnits - actual);
          if (actual > predUnits) a.faltante += actual - predUnits;
          else a.sobrante += predUnits - actual;
          if (actual > 0.5) a.obsConVentaReal++;
          if (actual < 0.5 && predUnits < 0.5) a.aciertosCero++;
        }
      }
    }
  }

  console.log(`\n=== SUCURSAL ${branch} — error agregado en unidades (todas las observaciones) ===`);
  printTable(models, "acc");
  console.log(`\n=== SUCURSAL ${branch} — solo productos de alto volumen (300+ uds en 3 años) ===`);
  printTable(models, "accVol");
}

function printTable(models, key) {
  const rows = [];
  for (const [name, m] of Object.entries(models)) {
    const a = m[key];
    if (!a.obs) continue;
    rows.push({
      modelo: name,
      observaciones: a.obs,
      "uds reales": Math.round(a.actualUnits),
      "uds predichas": Math.round(a.predUnits),
      "sesgo (pred/real)": a.actualUnits > 0 ? (a.predUnits / a.actualUnits).toFixed(2) : "-",
      faltante: Math.round(a.faltante),
      sobrante: Math.round(a.sobrante),
      "error abs/uds reales": a.actualUnits > 0 ? (a.absErr / a.actualUnits).toFixed(2) : "-",
    });
  }
  console.table(rows);
}
