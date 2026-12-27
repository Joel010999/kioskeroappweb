# Backtest: historial completo de dos años

## Requisito confirmado

La transcripción de la reunión del 22/12/2026, entre 00:07:10 y 00:09:21,
confirma que Lorenzo pidió combinar:

1. los últimos dos años completos;
2. las últimas seis semanas;
3. las mismas seis semanas del año anterior; y
4. la estacionalidad.

Este pedido no es QA-044. QA-044 señala que el backtest original usaba 10 días
de cobertura mientras producción usa 20; este análisis corrige esa diferencia.

## Método

- Script reproducible: `lorenzo-two-years.mjs`.
- Datos congelados: `data/ventas-semanales.csv`, del 01/01/2024 al 14/12/2026.
- Sucursales: Centro (2) y Jardín (3).
- Evaluación: 48 sábados, del 03/01/2026 al 28/11/2026.
- Observaciones producto/fecha: 210.320.
- Verdad futura: ventas de los 20 días de cobertura, prorrateadas desde los
  totales semanales disponibles.
- Métrica principal: WAPE (error absoluto total / ventas reales totales).
- Control temporal: calibración enero-junio y validación julio-noviembre.

Solo 2026 es evaluable de forma honesta: cada predicción necesita 104 semanas
anteriores completas y 20 días futuros observados.

## Resultado

| Modelo | WAPE total | Ene-jun | Jul-nov |
|---|---:|---:|---:|
| M3 actual (control) | 31,70% | 31,82% | 31,56% |
| Tres señales con igual peso | 34,56% | 33,91% | 35,31% |
| Estacional equivalente de hace 1 y 2 años | 36,79% | 37,41% | 36,06% |
| Historial 104s solo para estacional puro | **31,48%** | **31,55%** | **31,40%** |

Aplicar el historial largo globalmente empeora la predicción: productos
discontinuados o fuera de temporada conservan una media histórica positiva y
generan exceso. Agregar las semanas equivalentes de hace dos años también
empeora en ambos semestres.

La única variante que mejora en calibración y validación es acotada:

```text
si ventas_ultimas_6_semanas = 0
   y existe señal positiva en las semanas equivalentes del año pasado:
       demanda_semanal = promedio semanal neto de las últimas 104 semanas
si no:
       demanda_semanal = M3 actual
```

En los casos estacionales puros que efectivamente vuelven a vender, el WAPE
baja de 102,71% a 94,58%. El promedio respeta cortes de historial: las ventas
anteriores al corte no cuentan y el denominador usa únicamente las semanas
válidas posteriores.

## Decisión

Se implementa la variante acotada. No se implementan la mezcla global ni la
comparación estacional contra hace dos años porque el backtest muestra una
regresión clara.
