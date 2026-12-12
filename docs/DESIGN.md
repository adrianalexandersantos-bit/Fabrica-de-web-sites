# Sistema visual del panel

Estilo: SaaS minimalista y profesional. Modo oscuro por defecto, bordes finos, tarjetas compactas y sidebar fija. Las estadísticas de las imágenes de referencia no se copian: todas las cifras provienen del backend.

## Paleta (`public/app.css`)

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#0D0B09` | Fondo principal |
| `--bg2` | `#141210` | Fondo secundario (sidebar, columnas Kanban, drawer) |
| `--card` | `#1C1917` | Tarjetas |
| `--line` | `#292524` | Bordes |
| `--orange` / `--orange2` | `#FF7839` / `#FF5100` | Acento, barras de gráficos, estado activo |
| `--fg` / `--muted` | `#F5F5F5` / `#A1A1AA` | Texto principal / secundario |
| `--green` / `--red` | `#22C55E` / `#EF4444` | Correcto / error (siempre con icono o texto) |

Las series categóricas (`--s1…--s6`: `#e76624, #338ced, #00a888, #9887ef, #e24d8b, #d28e05`) superaron la validación de daltonismo y contraste sobre `#1C1917`. Los gráficos de una sola serie usan el naranja de marca.

## Gráficos (`public/lib/charts.js`)

- Un solo eje Y; nunca dos escalas.
- Barras naranjas con extremos redondeados de 4 px, separación entre barras, etiquetas numéricas selectivas (máximo y espaciadas) y tooltip con el desglose.
- Comparación con el período anterior: contorno punteado detrás de cada barra.
- Días sin datos todavía (retraso de Search Console): marca gris baja con el texto «pendiente». Nunca se dibujan como 0.
- Mapa mundial: rampa secuencial de un solo tono (naranja), con leyenda «menos → más» y clic para ver el detalle del país.

## Componentes

- KPI con insignia de procedencia (Real, Estimado, Proyección, Pendiente, No disponible, Demo) y tooltip de fuente y fecha.
- Flujo de 9 etapas: el contador de cada etapa es real y un punto pulsante indica que hay trabajo en curso.
- Kanban:
  - 11 columnas con desplazamiento horizontal.
  - En pantallas de 860 px o menos, un selector de etapa muestra una sola columna.
- Drawer lateral de detalle: acciones, pruebas, control de calidad, logs, llamadas a la IA, tareas y vista previa aislada.
- Estado en directo: punto verde en la sidebar mientras la conexión SSE está abierta.
