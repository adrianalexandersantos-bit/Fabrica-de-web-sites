# Despliegue en un VPS de Hostinger

Requisitos: Ubuntu 22.04/24.04, Node.js 22 o superior (usa `node:sqlite`), nginx y certbot.

1. Copie el proyecto en `/opt/webfactory-ai` (con git clone o rsync) y ejecute `sudo bash deploy/install.sh`. El script:
   - crea el usuario `webfactory`;
   - instala las dependencias y, opcionalmente, Chromium para las pruebas en navegador;
   - genera un `.env` con `MASTER_KEY` y `SETUP_TOKEN` aleatorios;
   - migra la BD;
   - instala el servicio systemd.
2. Edite `.env`: ponga `PANEL_PUBLIC_URL=https://panel.su-dominio.com`. **Guarde una copia de `MASTER_KEY` fuera del servidor**: sin ella las credenciales guardadas no se pueden descifrar.
3. nginx: adapte `deploy/nginx.conf` (panel y un bloque `server` por sitio) y obtenga los certificados con `certbot --nginx -d panel… -d tools…`.
4. Abra el panel. La primera vez pide `SETUP_TOKEN` para crear el administrador (contraseña de 12 caracteres o más). Después borre `SETUP_TOKEN` del `.env`. Alternativa: `npm run create-admin -- admin`.
5. En **Configuración → Dominios**, dé de alta cada dominio:
   - destino `localfs` con la carpeta `/var/www/sites/<dominio>`;
   - pulse «Probar destino»;
   - añada el ID de medición GA4, el ID de propiedad, la propiedad de Search Console y el `ca-pub` de AdSense.
6. En **Integraciones**:
   - guarde la API key de Anthropic y pruébela;
   - cree el cliente OAuth de Google, registre la URI de redirección que muestra el panel y pulse «Conectar con Google». OAuth es imprescindible para AdSense;
   - opcionalmente, use una cuenta de servicio para GA4 y Search Console;
   - pulse «Importar historial».
7. En **Configuración → Presupuesto**, fije los límites de gasto de IA. En **Fábrica**, active el modo automático cuando esté conforme con los resultados en modo manual.

## Operación

- Logs: `journalctl -u webfactory -f`.
- Actualizar: `git pull && npm ci --omit=dev && systemctl restart webfactory`. Las migraciones son aditivas y se aplican al arrancar.
- Copias de seguridad: `/var/lib/webfactory` (BD SQLite en modo WAL; use `sqlite3 webfactory.db ".backup backup.db"`), `/var/www/sites` y `.env`.
- Reinicios o caídas: las tareas en curso se recuperan al vencer su lease y se reintentan. No se pierden.
- Hosting compartido de Hostinger (sin Node): use el destino `ssh` desde otro servidor que ejecute el panel, y guarde la clave privada en Integraciones.
