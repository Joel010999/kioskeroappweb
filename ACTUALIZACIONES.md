# Actualizaciones — semana del 14 al 19 de diciembre de 2026

Resumen de todo lo que cambió en el sistema esta semana, con foco en los **cambios de lógica** (los que modifican números o comportamiento) para que se puedan revisar y probar.

- **Rama:** `desarrollo`. **Nada de esto está en `main` ni en producción todavía.**
- **Commits:** 13, del martes 15/12 al sábado 19/12. El primer commit de la semana es del martes 15.
- **Estado de calidad al cierre:** typecheck y lint sin errores; suite de tests en verde (588 tests, 69 archivos).

---

## 1. Línea de tiempo

| Fecha | Área | Qué cambió | Commit |
|---|---|---|---|
| Mar 15/12 | Dashboard | Las unidades netas cuentan solo ventas minoristas | `8e69b20` |
| Mar 15/12 | Pedidos | La importación de pedidos desde Excel funciona de verdad | `c313337` |
| Mar 15/12 | Reposición | Confirmar por proveedor ya no pierde cantidades | `3392862` |
| Mar 15/12 | Bot WhatsApp | "hoy" y "ayer" usan la fecha real de Argentina | `109748e` |
| Mar 15/12 | Reposición | Consulta semanal reescrita: de ~14 s a ~0,4 s | `49f7183` |
| Mar 15/12 | Reposición | Simulador de pruebas contra 3 años de ventas | `992c291` |
| Mar 15/12 | Reposición | Demanda estacional (M3): **cambia las sugerencias** | `fc0b810` |
| Mar 15/12 | Reposición | Explicación en criollo de cada sugerencia + arreglo de campos vacíos | `63404f2` |
| Mar 15/12 | Bot WhatsApp | Capa de IA opcional, audios y "explicame esta sugerencia" | `9edb9b7` |
| Jue 17/12 | Bot WhatsApp | Explicaciones con cantidades reales y aviso de datos desactualizados | `20b7b9f` |
| Jue 17/12 | Bot WhatsApp | El aviso de datos desactualizados ahora se muestra en métricas | `d4d63cd` |
| Sáb 19/12 | Bot WhatsApp | Continuidad de métricas, fechas legibles, "1 bulto" | `d52efd0` |
| Sáb 19/12 | Front | Rebranding, listas ordenadas por lo que pide Mónica, buscador, tablas | `46e351f` |

---

## 2. Cambios de lógica

### 2.1 Dashboard: unidades netas solo de ventas minoristas (`8e69b20`)
- **Antes:** las unidades netas sumaban todas las filas de salida (incluidas las transferencias a sucursales, tipo `HOJC`) y restaban todas las entradas (incluida la mercadería recibida del depósito, tipo `HOJD`). Centro mostraba unas 8 veces menos ventas que las reales.
- **Ahora:** cuentan solo las ventas `TICK`, `PRES` y `FACV`, menos las notas de crédito `NC_V` y `NC_F`. La cantidad de movimientos sigue el mismo criterio.
- **Alcance:** lo usan el dashboard web y las métricas del bot de WhatsApp, así que los dos muestran el mismo número.
- **Para probar:** comparar "Unidades netas" de Centro contra lo que se espera de ventas reales del período.

### 2.2 Importación de pedidos desde Excel (`c313337`, migración `020`)
Había cuatro defectos que hacían la importación inutilizable o engañosa:
1. La restricción de base de datos `confidence_at_creation` rechazaba el valor `'EXCEL'`, así que la operación siempre se deshacía. Lo corrige la **migración 020**.
2. El selector de hoja elegía la hoja con más filas. Al reimportar la plantilla del propio sistema leía "Instrucciones" en vez de "Pedido". Ahora elige la hoja por los encabezados reconocibles de un pedido.
3. Si el Excel traía el mismo artículo repetido, chocaba contra la regla única (pedido, artículo) y tiraba abajo todo el pedido. Ahora **suma las cantidades**.
4. Reimportar el mismo archivo mostraba una pantalla falsa de "pedido creado". Ahora avisa que el pedido ya existía y enlaza a él.
- **Para probar:** exportar un pedido a Excel y volver a importarlo; probar también un Excel con un artículo repetido.

### 2.3 Reposición: confirmar por proveedor ya no pierde cantidades (`3392862`)
- **Antes:** si la semana ya tenía un pedido, confirmar el siguiente proveedor devolvía "creado = falso" con HTTP 200 y la pantalla quitaba esos productos del borrador como si ya se hubieran pedido.
- **Ahora:** el servidor responde **409 `ORDER_ALREADY_EXISTS`**. La pantalla conserva las cantidades cargadas, explica que no se agregó nada y enlaza al pedido existente.
- **También:** el enlace "solicitud existente" iba por el número visible del pedido, pero la pantalla de detalle busca primero por id interno. Cuando número e id divergen abría otro pedido. Corregido.

### 2.4 Bot: "hoy" y "ayer" con la fecha real (`109748e`)
- **Antes:** la fecha de referencia estaba fija en `2026-10-18`, así que todo período relativo apuntaba al día equivocado.
- **Ahora:** usa la fecha actual de `America/Argentina/Buenos_Aires`. Las fechas de referencia explícitas siguen funcionando para los tests.

### 2.5 Reposición: consulta semanal reescrita (`49f7183`)
- **Resultado:** de ~14 s a ~0,4 s (≈29 veces más rápida) **sin cambiar los resultados**. En producción tardaba ~35 s medido por API.
- **Qué se arregló:** la métrica del año anterior se recalculaba 1.809 veces (una por producto); se escaneaba toda la historia de movimientos sin acotar fecha; y `fedepo` se convertía a fecha fila por fila, lo que impedía usar el índice.
- **Verificación hecha en su momento:** mismo conjunto de 2.008 filas, sin diferencias numéricas reales (solo 332 diferencias de formato del cero en `weekly_average`, invisibles en la API).

### 2.6 Reposición: demanda estacional (M3) (`992c291`, `fc0b810`) — cambia las sugerencias
- **Antes:** la demanda semanal era la mediana retrospectiva (ventana ganadora actual contra año pasado).
- **Ahora:** es el **promedio de dos cosas**:
  1. la mediana retrospectiva de siempre, y
  2. la previsión estacional: ventas del año pasado en las mismas semanas que se van a cubrir (52 semanas atrás), ponderadas por días de cobertura y ajustadas por la tendencia del año (últimas 6 semanas contra esas mismas semanas del año pasado, acotada entre 0,5 y 2,0).
- Si no hay datos del año pasado en esas semanas, se usa solo la retrospectiva.
- La detección de demanda irregular **no cambia**: sigue usando la mediana de la ventana ganadora sin mezclar.
- **Por qué:** se probó con un simulador contra 3 años de ventas reales (92 sábados de planificación × productos × sucursales):

| Fórmula | Error absoluto | Sesgo |
|---|---|---|
| Anterior | 0,37 | 1,18 (sobrepredice 18 %) |
| M3 (la nueva) | 0,30 | 1,06 |

  En chocolates, agosto dejó de sobrepredecir el pico de julio (1,04 contra 1,16).
- **Para probar:** abrir Reposición semanal y revisar si las cantidades sugeridas de productos estacionales (por ejemplo chocolates) tienen sentido para la época del año.
- El simulador está en `scripts/backtest/` (los datos extraídos están en `.gitignore`).

### 2.7 Reposición: explicación de cada sugerencia (`63404f2`)
- Nuevo `explain-replenishment.ts`: explica en criollo por qué se sugiere una cantidad, usando solo los números reales del cálculo (demanda mezclada, referencia del año pasado, tendencia, objetivo de 10 días, stock y depósito).
- **Arreglo de un error:** `seasonal_weekly`, `trend_factor` y `weekly_demand_window` no estaban en el `SELECT` final y llegaban vacíos a la API. Ahora se devuelven.

### 2.8 Bot de WhatsApp (`9edb9b7`, `20b7b9f`, `d4d63cd`, `d52efd0`)
- **Intención nueva `EXPLAIN_SUGGESTION`:** "¿por qué me sugiere pedir tantos de X?". Se detecta por reglas y se responde con el motor de explicación. Los números siempre los calcula el sistema, nunca la IA.
- **Capa de IA con OpenAI, opcional:** solo se activa si existe la variable `OPENAI_API_KEY`. Sin la variable el bot funciona como antes.
  - Si las reglas no entienden un mensaje (criollo, errores de tipeo), `gpt-4o-mini` lo traduce a una intención estructurada que se ejecuta por las consultas de siempre.
  - Los **audios** se transcriben con Whisper antes de entrar al flujo normal.
- **Datos desactualizados:** si la sincronización no cubre el período consultado, el bot avisa en la respuesta, también en las métricas.
- **Productos mal interpretados:** hay un nuevo buscador de coincidencias para evitar errores con nombres sucios o dichos en un audio.
- **Equivalencia unidades y bultos:** queda explícita en las explicaciones.
- **Continuidad de conversación:** una respuesta corta (hasta 5 palabras) después de una consulta de métricas, que nombra otra sucursal o un período, conserva el contexto anterior en lugar de empezar de cero.
- **Frases de "no hubo ventas":** "no vendimos nada", "no hubo ventas" o "sin ventas" se interpretan como un pedido de resumen de métricas. Si llegan justo después de otra consulta de métricas, mantienen su período y su sucursal.
- **Detalles:** el período se muestra como `dd/mm/aaaa` y se dice "1 bulto" en singular.

### 2.9 Front: listas ordenadas por lo que pide Mónica (`46e351f`)
Los productos que ya se pidieron aparecen **primero**, en tres pantallas.

- **Qué cuenta como "pedido":** cualquier pedido que no sea borrador ni esté cancelado, de **ambas sucursales juntas** (frecuencia general, no por sucursal).
- **Orden dentro de los pedidos:** primero por cantidad de pedidos en que aparece, y después por unidades pedidas.

| Pantalla | Orden ahora |
|---|---|
| Resumen, "Estado de stock" | Productos pedidos primero. El resto por saldo más bajo primero. Llevan la leyenda "Se pide habitualmente". |
| Resumen, "Atención operativa" | Los paneles de saldo negativo y sin stock priorizan los artículos pedidos. |
| Stock base | Activos primero. Dentro, los pedidos, y después alfabético. |
| Abastecimiento | Los pedidos primero. Con filtro de revisión sugerida, luego por entradas históricas, y después alfabético. |

- **Cosas a saber:** hoy hay solo 4 pedidos en el historial (2 confirmados y 2 despachados, todos de Centro), así que casi todo empata en 1 a 3 pedidos. El orden se afina solo a medida que se hagan más pedidos. La leyenda "Se pide habitualmente" aparece con un único pedido histórico.
- **Los artículos que no son mercadería** (VIRTUAL, ENVÍOS) siguen existiendo en las listas, pero ya no aparecen arriba de todo: quedan después de los productos que se piden.

### 2.10 Front: buscador de pedidos (`46e351f`)
- **Solo números** (`5` o `#5`): busca número de pedido exacto o código de artículo exacto. Antes `5` coincidía con casi todo, porque comparaba contra los nombres de cientos de productos.
- **Texto** (`misky`): busca dentro del nombre de los productos. Los caracteres `%` y `_` se toman como texto normal y no como comodines.
- Espera 350 ms después de tipear antes de buscar.
- Si llega una respuesta vieja después de una más nueva, se descarta (también en Abastecimiento).
- Aplica a Mis pedidos, la bandeja de depósito y los pedidos de reposición.

### 2.11 Front: otras aclaraciones de lógica
- **Stock base:** la fórmula **no cambió**. Solo se reescribió el texto de la tarjeta, que ahora explica el cálculo en 3 pasos simples. Los botones "Guardar" se ven apagados hasta que se edita la fila.
- **Abastecimiento:** se eliminó el desplegable "Abastecimiento", que hacía lo mismo que las píldoras. Ahora los filtros están agrupados en dos bloques: Abastecimiento y Revisión sugerida. La sucursal se muestra como "Centro" o "Jardín" en vez de "PV2". Se reemplazó "Marcar revisado" por "Ya lo revisé" y se quitó el texto "Confianza media".

---

## 3. Cambios de interfaz

- **Marca:** logo en el login y en todas las pantallas internas (`BrandLogo`), ícono de pestaña nuevo (`icon.png` reemplaza `icon.svg`). Paleta: rojo `#e30613` (predomina), azul `#0b4fa8` para títulos y amarillo `#f5d000` como secundario. Los estados con significado siguen igual: verde correcto, ámbar aviso, azul despachado.
- **Tablas:** sin ancho fijo, ya no obligan a mover la pantalla de izquierda a derecha. En ventanas angostas se ocultan columnas menos importantes y en celular se convierten en tarjetas.
- **Paginación:** botones tipo píldora y un indicador de página claro. Aplica a todas las pantallas.
- **Barras de acciones y filtros:** en tarjeta blanca, ordenadas. En Reposición quedan Restaurar, Exportar, Importar y Revisar y confirmar en una sola barra.
- **Mis pedidos:** encabezado compacto, tarjetas de resumen redondeadas, buscador corto con lupa y filtros alineados.
- **Accesibilidad:** el texto secundario sobre los paneles rojos ahora es blanco (antes tenía poco contraste), los filtros desplegables muestran el foco del teclado y el campo de fecha de Planificación quedó alineado.

---

## 4. Qué conviene probar

1. **Resumen:** "Unidades netas" de Centro, el orden de "Estado de stock" (arrancar con Red Point, Misky, Vocación Vai) y que el texto sobre el panel rojo se lea bien.
2. **Mis pedidos:** buscar `5`, `#5`, `misky` y `100%`. Achicar la ventana y confirmar que no hay scroll horizontal. Probar en celular.
3. **Importar Excel:** exportar un pedido, reimportarlo, y probar con un artículo repetido.
4. **Reposición semanal:** velocidad de carga, cantidades sugeridas de productos estacionales y confirmar dos proveedores seguidos en la misma semana (debe conservar las cantidades del segundo).
5. **Stock base y Abastecimiento:** orden de los productos, que los filtros se entiendan y que "Guardar" solo se active al editar.
6. **Bot de WhatsApp:** "hoy" y "ayer", un audio, "¿por qué me sugiere pedir X?" y una consulta de períodos viejos (debe avisar si faltan datos).

---

## 5. Para el despliegue

- **Migración:** `migrations/020_excel_import_confidence.sql`. `railway.toml` ya corre `npm run db:migrate` antes de cada deploy.
- **Dependencia nueva:** `openai` (en `package.json`), hace falta `npm install`.
- **Variable opcional:** `OPENAI_API_KEY`. Sin ella, el bot sigue funcionando por reglas, sin IA ni audios.

---

## 6. Pendientes menores conocidos

- Algunos botones chicos quedan por debajo de los 40 px recomendados para tocar en celular.
- En Abastecimiento, la fila sigue visible un momento después de tocar "Ya lo revisé", aunque el filtro activo ya no la incluiría.
- En Stock base, los filtros de rubro y proveedor no se limpian al cambiar de sucursal.
- Entre 781 y 950 px de ancho, el listado de pedidos no muestra ninguna columna de fecha.
- En Stock base, Abastecimiento y el dashboard, `%` y `_` siguen actuando como comodines en la búsqueda (ya pasaba antes; solo se corrigió en pedidos).
- La leyenda "Se pide habitualmente" podría exigir un mínimo de pedidos en lugar de uno solo.
- El orden por productos pedidos es general entre sucursales. Si se prefiere por sucursal, hay que filtrar por sucursal la consulta de pedidos en las tres pantallas.
