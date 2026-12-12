# Procedencia de los datos

Toda cifra del panel viaja como `metric(value, { kind, source, updatedAt, note })` (`src/lib/metrics.js`) y se muestra con su insignia.

| Tipo | Significado | Ejemplos |
|---|---|---|
| `real` | Dato leído de una fuente primaria | Páginas publicadas (BD); sesiones (GA4 Data API); clics (Search Console); ingresos (AdSense) |
| `estimated` | Cálculo derivado o dato provisional del proveedor | Costo de IA = tokens × tarifa configurada; ingreso por página o categoría (AdSense del dominio repartido según páginas vistas); ingresos del día en curso |
| `projection` | Extrapolación explícita | Proyección de ingresos a 30 días (regresión lineal; requiere ≥ 14 días) |
| `pending` | La integración aún no se ha sincronizado | KPIs de GA4 antes de conectar Google |
| `unavailable` | No hay dato posible con la información actual | RPM sin páginas vistas |
| `demo` | Dato de demostración (`is_demo`) | Nunca se mezcla con datos reales sin insignia |

## Reglas

- No hay indicadores inventados. Si falta una integración, el KPI muestra «—» y la insignia «Pendiente».
- Crecimiento con base cero: no se calcula el porcentaje. Se muestra el aumento absoluto con una nota (`growth()`).
- Los clics de Search Console y las sesiones orgánicas de Analytics son métricas distintas y nunca se suman ni se sustituyen entre sí.
- Search Console tiene 2–3 días de retraso. Los días todavía sin dato se dibujan como «pendiente», no como 0.
- Usuarios en un período: es la suma de usuarios diarios, no de usuarios únicos. Así lo indica la nota del KPI.
- AdSense no informa por página. Los valores por página y categoría son estimaciones etiquetadas como tales.
- Toda sincronización queda registrada en `sync_runs` (inicio, fin, filas, error). El panel muestra la hora de la última sincronización correcta.
- Nunca se generan clics, impresiones ni visitas artificiales.
