// Backtest del pedido de Lorenzo (reunion 22/12/2026):
// combinar 104 semanas completas con las ultimas 6 semanas, las mismas 6
// semanas del ano anterior y la senal estacional. No modifica produccion.
import {
  addDays,
  isoDate,
  loadSales,
  percentileCont5,
  planningSaturdays,
  weekStart,
  weeklySeries,
  weeksBetween,
} from "./lib.mjs";

const DATA = new URL("./data/ventas-semanales.csv", import.meta.url).pathname.replace(
  /^\/([A-Za-z]:)/,
  "$1",
);
const COVERAGE_DAYS = 20;
const RECENT_WEEKS = 6;
const HISTORY_WEEKS = 104;
const SCALE = COVERAGE_DAYS / 7;
const EVALUATION_FROM = "2026-01-03";
const EVALUATION_TO = "2026-11-28";

const { sales } = loadSales(DATA);
const saturdays = planningSaturdays(EVALUATION_FROM, EVALUATION_TO);

function shiftedWeek(week, weeksAgo) {
  return isoDate(addDays(new Date(`${week}T00:00:00Z`), -7 * weeksAgo));
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function clampTrend(current, reference) {
  if (reference > 0 && current > 0) return Math.min(2, Math.max(0.5, current / reference));
  if (reference > 0 && current === 0) return 0.5;
  return 1;
}

function forwardCoverage(planningDate) {
  const result = new Map();
  const start = new Date(`${planningDate}T00:00:00Z`);
  for (let offset = 0; offset < COVERAGE_DAYS; offset += 1) {
    const week = isoDate(weekStart(addDays(start, offset)));
    result.set(week, (result.get(week) ?? 0) + 1);
  }
  return result;
}

function weightedFutureWeekly(seriesByWeek, coverage, yearsAgo) {
  let weighted = 0;
  let observed = false;
  for (const [futureWeek, days] of coverage) {
    const quantity = seriesByWeek.get(shiftedWeek(futureWeek, 52 * yearsAgo)) ?? 0;
    weighted += quantity * days;
    observed ||= quantity > 0;
  }
  return observed ? weighted / COVERAGE_DAYS : null;
}

function truthForCoverage(seriesByWeek, coverage) {
  let total = 0;
  for (const [week, days] of coverage) {
    total += ((seriesByWeek.get(week) ?? 0) / 7) * days;
  }
  return total;
}

function signals(seriesByWeek, planningDate) {
  const monday = weekStart(new Date(`${planningDate}T00:00:00Z`));
  const currentWeeks = weeksBetween(
    isoDate(addDays(monday, -7 * RECENT_WEEKS)),
    isoDate(monday),
  );
  const lastYearWeeks = currentWeeks.map((week) => shiftedWeek(week, 52));
  const historyWeeks = weeksBetween(
    isoDate(addDays(monday, -7 * HISTORY_WEEKS)),
    isoDate(monday),
  );
  const current = weeklySeries(seriesByWeek, currentWeeks);
  const lastYear = weeklySeries(seriesByWeek, lastYearWeeks);
  const history = weeklySeries(seriesByWeek, historyWeeks);
  const recent26 = history.slice(-26);
  const coverage = forwardCoverage(planningDate);

  const retrospective = Math.max(percentileCont5(current), percentileCont5(lastYear));
  const seasonalOneYear = weightedFutureWeekly(seriesByWeek, coverage, 1);
  const trendOneYear = clampTrend(sum(current), sum(lastYear));
  const seasonalAdjusted =
    seasonalOneYear === null ? null : seasonalOneYear * trendOneYear;
  const m3 =
    seasonalAdjusted === null
      ? retrospective
      : (retrospective + seasonalAdjusted) / 2;

  const twoYearMean = sum(history) / HISTORY_WEEKS;
  const twoYearsAgoWeeks = currentWeeks.map((week) => shiftedWeek(week, 104));
  const twoYearsAgo = weeklySeries(seriesByWeek, twoYearsAgoWeeks);
  const seasonalTwoYearsAgo = weightedFutureWeekly(seriesByWeek, coverage, 2);
  const seasonalValues = [seasonalOneYear, seasonalTwoYearsAgo].filter(
    (value) => value !== null,
  );
  const seasonalTwoYearBase =
    seasonalValues.length > 0 ? sum(seasonalValues) / seasonalValues.length : null;
  const trendTwoYear = clampTrend(
    sum(current),
    (sum(lastYear) + sum(twoYearsAgo)) / 2,
  );
  const seasonalTwoYearAdjusted =
    seasonalTwoYearBase === null ? null : seasonalTwoYearBase * trendTwoYear;
  const m3TwoYearSeasonal =
    seasonalTwoYearAdjusted === null
      ? retrospective
      : (retrospective + seasonalTwoYearAdjusted) / 2;

  return {
    truth: truthForCoverage(seriesByWeek, coverage),
    currentSum: sum(current),
    historicalSum: sum(history),
    recent26Sum: sum(recent26),
    hasSeasonalEvidence: seasonalOneYear !== null,
    m3,
    twoYearMean,
    m3TwoYearSeasonal,
    // Traduccion literal del acuerdo: tres senales con el mismo peso.
    lorenzoEqual:
      seasonalAdjusted === null
        ? (retrospective + twoYearMean) / 2
        : (retrospective + seasonalAdjusted + twoYearMean) / 3,
    // Alternativas conservadoras para medir el costo/beneficio del historial largo.
    history25: m3 * 0.75 + twoYearMean * 0.25,
    history50: m3 * 0.5 + twoYearMean * 0.5,
    historyFloor25: Math.max(m3, twoYearMean * 0.25),
    historyFloor50: Math.max(m3, twoYearMean * 0.5),
    zeroFallback10: m3 === 0 ? twoYearMean * 0.1 : m3,
    zeroFallback25: m3 === 0 ? twoYearMean * 0.25 : m3,
    zeroRecent26Fallback25:
      m3 === 0 && sum(recent26) > 0 ? twoYearMean * 0.25 : m3,
    zeroRecent26Fallback50:
      m3 === 0 && sum(recent26) > 0 ? twoYearMean * 0.5 : m3,
    seasonalPureHistory50:
      sum(current) === 0 && seasonalOneYear !== null
        ? m3 * 0.5 + twoYearMean * 0.5
        : m3,
    seasonalPureHistory25:
      sum(current) === 0 && seasonalOneYear !== null
        ? m3 * 0.75 + twoYearMean * 0.25
        : m3,
    seasonalPureHistory75:
      sum(current) === 0 && seasonalOneYear !== null
        ? m3 * 0.25 + twoYearMean * 0.75
        : m3,
    seasonalPureHistory100:
      sum(current) === 0 && seasonalOneYear !== null ? twoYearMean : m3,
    sparseRecentHistory50:
      m3 === 0 && sum(current) > 0 ? m3 * 0.5 + twoYearMean * 0.5 : m3,
    sparseRecentHistory100:
      m3 === 0 && sum(current) > 0 ? twoYearMean : m3,
    twoYearSeasonalHistory25: m3TwoYearSeasonal * 0.75 + twoYearMean * 0.25,
  };
}

const models = {
  "M3 actual (control)": (row) => row.m3,
  "Lorenzo 3 senales iguales": (row) => row.lorenzoEqual,
  "M3 + 25% historial 104s": (row) => row.history25,
  "M3 + 50% historial 104s": (row) => row.history50,
  "M3 con piso 25% historial": (row) => row.historyFloor25,
  "M3 con piso 50% historial": (row) => row.historyFloor50,
  "M3 cero -> 10% historial": (row) => row.zeroFallback10,
  "M3 cero -> 25% historial": (row) => row.zeroFallback25,
  "M3 cero + venta 26s -> 25% hist.": (row) => row.zeroRecent26Fallback25,
  "M3 cero + venta 26s -> 50% hist.": (row) => row.zeroRecent26Fallback50,
  "M3 estacional puro + 50% hist.": (row) => row.seasonalPureHistory50,
  "M3 estacional puro + 25% hist.": (row) => row.seasonalPureHistory25,
  "M3 estacional puro + 75% hist.": (row) => row.seasonalPureHistory75,
  "M3 estacional puro -> historial": (row) => row.seasonalPureHistory100,
  "M3 disperso reciente + 50% hist.": (row) => row.sparseRecentHistory50,
  "M3 disperso reciente -> historial": (row) => row.sparseRecentHistory100,
  "M3 estacional 2 anos": (row) => row.m3TwoYearSeasonal,
  "M3 est. 2 anos + 25% hist.": (row) => row.twoYearSeasonalHistory25,
};

const observations = [];
for (const branch of [2, 3]) {
  for (const [articleId, seriesByWeek] of sales.get(branch) ?? []) {
    for (const planningDate of saturdays) {
      const row = signals(seriesByWeek, planningDate);
      if (row.historicalSum <= 0) continue;
      observations.push({ branch, articleId, planningDate, ...row });
    }
  }
}

function metricRows(rows) {
  return Object.entries(models)
    .map(([model, predict]) => {
      let absoluteError = 0;
      let under = 0;
      let over = 0;
      let predicted = 0;
      let actual = 0;
      for (const row of rows) {
        const prediction = Math.max(0, predict(row) * SCALE);
        const error = prediction - row.truth;
        absoluteError += Math.abs(error);
        under += Math.max(0, -error);
        over += Math.max(0, error);
        predicted += prediction;
        actual += row.truth;
      }
      return {
        model,
        n: rows.length,
        WAPE: actual > 0 ? (100 * absoluteError) / actual : 0,
        MAE: rows.length > 0 ? absoluteError / rows.length : 0,
        "sesgo %": actual > 0 ? (100 * (predicted - actual)) / actual : 0,
        "faltante %": actual > 0 ? (100 * under) / actual : 0,
        "exceso %": actual > 0 ? (100 * over) / actual : 0,
      };
    })
    .sort((left, right) => left.WAPE - right.WAPE)
    .map((row) => ({
      ...row,
      WAPE: row.WAPE.toFixed(2),
      MAE: row.MAE.toFixed(2),
      "sesgo %": row["sesgo %"].toFixed(2),
      "faltante %": row["faltante %"].toFixed(2),
      "exceso %": row["exceso %"].toFixed(2),
    }));
}

const segments = {
  "TOTAL 2026": observations,
  "CALIBRACION ene-jun": observations.filter((row) => row.planningDate < "2026-07-01"),
  "VALIDACION jul-nov": observations.filter((row) => row.planningDate >= "2026-07-01"),
  "SIN VENTA ultimas 6s": observations.filter(
    (row) => row.currentSum === 0 && row.historicalSum > 0,
  ),
  "CON SENAL ESTACIONAL": observations.filter((row) => row.hasSeasonalEvidence),
  "M3 CERO Y VUELVE A VENDER": observations.filter(
    (row) => row.m3 === 0 && row.truth > 0,
  ),
  "M3 CERO (incluye verdad cero)": observations.filter((row) => row.m3 === 0),
  "ESTACIONAL PURO QUE VENDE": observations.filter(
    (row) =>
      row.currentSum === 0 &&
      row.hasSeasonalEvidence &&
      row.truth > 0,
  ),
  "VENTA RECIENTE DISPERSA, M3 CERO": observations.filter(
    (row) => row.m3 === 0 && row.currentSum > 0,
  ),
};

console.log(
  `Cobertura=${COVERAGE_DAYS}d | evaluacion=${EVALUATION_FROM}..${EVALUATION_TO} | ` +
    `sabados=${saturdays.length} | observaciones=${observations.length}`,
);
for (const [segment, rows] of Object.entries(segments)) {
  console.log(`\n=== ${segment} (${rows.length}) ===`);
  console.table(metricRows(rows));
}
