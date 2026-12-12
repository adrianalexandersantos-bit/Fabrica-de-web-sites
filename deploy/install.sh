#!/usr/bin/env bash
# WebFactory AI — instalador para un VPS de Hostinger (Ubuntu 22.04 / 24.04).
#
# Uso (como root, desde la carpeta descomprimida del proyecto):
#   bash deploy/install.sh                         # panel en el nombre del VPS (srvXXXX.hstgr.cloud)
#   bash deploy/install.sh --panel panel.midominio.com
#
# Se puede volver a ejecutar para actualizar: conserva .env, la base de datos y los sitios.
# Al terminar muestra el ENLACE para crear su usuario y seguir el asistente paso a paso.
set -euo pipefail

APP=/opt/webfactory-ai
DATA=/var/lib/webfactory
SITES=/var/www/sites
PORT=3070
PANEL=""
SKIP_BROWSER=0
while [ $# -gt 0 ]; do
  case "$1" in
    --panel) PANEL="$2"; shift 2 ;;
    --no-browser) SKIP_BROWSER=1; shift ;;
    *) echo "Opción desconocida: $1"; exit 1 ;;
  esac
done

say() { printf '\n\033[1;33m▶ %s\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "Ejecute como root (sudo bash deploy/install.sh)"; exit 1; }
[ -f /etc/os-release ] && . /etc/os-release
case "${ID:-}" in ubuntu|debian) ;; *) echo "Sistema no soportado (${ID:-desconocido}). Use la plantilla Ubuntu 24.04 del VPS."; exit 1 ;; esac
SRC="$(cd "$(dirname "$0")/.." && pwd)"
export DEBIAN_FRONTEND=noninteractive
export HOME="${HOME:-/root}"
# En el primer arranque del VPS las actualizaciones automáticas pueden tener apt ocupado: esperar en lugar de fallar.
echo 'DPkg::Lock::Timeout "900";' > /etc/apt/apt.conf.d/90webfactory-lock

say "Paquetes del sistema"
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg rsync openssl debian-keyring debian-archive-keyring apt-transport-https dnsutils >/dev/null

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  say "Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi

if ! command -v caddy >/dev/null; then
  say "Caddy (servidor web con HTTPS automático)"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi

say "Usuario y carpetas"
id webfactory >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin webfactory
mkdir -p "$APP" "$DATA" "$SITES"
chown -R webfactory:webfactory "$DATA" "$SITES"
chmod 755 "$SITES"

say "Copiando la aplicación a $APP"
if [ "$SRC" != "$APP" ]; then
  rsync -a --delete --exclude node_modules --exclude data --exclude .env --exclude .browsers --exclude .git "$SRC/" "$APP/"
fi
chown -R webfactory:webfactory "$APP"
cd "$APP"
sudo -u webfactory -H npm ci --omit=dev --no-audit --no-fund

# IP pública y nombre del panel
PUBLIC_IP="$(curl -fsS4 --max-time 10 https://api.ipify.org || ip -4 route get 1.1.1.1 | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}')"
if [ -z "$PANEL" ] && [ -f .env ]; then PANEL="$(grep -E '^PANEL_PUBLIC_URL=' .env | sed 's#.*https\?://##; s#/.*##')"; fi
if [ -z "$PANEL" ]; then
  H="$(hostname -f 2>/dev/null || hostname)"
  if [ -n "$H" ] && [ "$(dig +short A "$H" | tail -n1)" = "$PUBLIC_IP" ]; then PANEL="$H"
  else PANEL="panel-${PUBLIC_IP//./-}.sslip.io"; fi
fi
if [ "$(dig +short A "$PANEL" | tail -n1)" != "$PUBLIC_IP" ]; then
  echo "AVISO: $PANEL no apunta todavía a $PUBLIC_IP. Cree el registro A en el DNS y vuelva a ejecutar el instalador."
fi

say "Configuración (.env)"
SETUP_TOKEN=""
if [ ! -f .env ]; then
  SETUP_TOKEN="${WF_SETUP_TOKEN:-$(openssl rand -hex 16)}"
  cat > .env <<EOF
NODE_ENV=production
HOST=127.0.0.1
PORT=$PORT
PANEL_PUBLIC_URL=https://$PANEL
DATA_DIR=$DATA
SITES_ROOT=$SITES
PUBLIC_IP=$PUBLIC_IP
MASTER_KEY=$(openssl rand -hex 32)
SETUP_TOKEN=$SETUP_TOKEN
COOKIE_SECURE=1
PLAYWRIGHT_BROWSERS_PATH=$APP/.browsers
EOF
else
  sed -i "s#^PANEL_PUBLIC_URL=.*#PANEL_PUBLIC_URL=https://$PANEL#; s#^PUBLIC_IP=.*#PUBLIC_IP=$PUBLIC_IP#" .env
  grep -q '^PUBLIC_IP=' .env || echo "PUBLIC_IP=$PUBLIC_IP" >> .env
  grep -q '^SITES_ROOT=' .env || echo "SITES_ROOT=$SITES" >> .env
  SETUP_TOKEN="$(grep -E '^SETUP_TOKEN=' .env | cut -d= -f2 || true)"
fi
chown webfactory:webfactory .env && chmod 600 .env

if [ "$SKIP_BROWSER" = 0 ]; then
  say "Navegador headless para las pruebas de calidad (opcional)"
  ( sudo -u webfactory -H env PLAYWRIGHT_BROWSERS_PATH="$APP/.browsers" npm install --no-save --no-audit --no-fund playwright >/dev/null \
    && npx --yes playwright install-deps chromium >/dev/null \
    && sudo -u webfactory -H env PLAYWRIGHT_BROWSERS_PATH="$APP/.browsers" npx playwright install chromium >/dev/null ) \
    || echo "No se pudo instalar Chromium: las páginas se probarán sin navegador (puede reintentarlo más tarde)."
fi

say "Base de datos"
sudo -u webfactory -H bash -c "set -a; . $APP/.env; set +a; node --disable-warning=ExperimentalWarning scripts/migrate.js"

say "Servicio del sistema"
cp deploy/webfactory.service /etc/systemd/system/webfactory.service
systemctl daemon-reload
systemctl enable webfactory >/dev/null 2>&1
systemctl restart webfactory

say "HTTPS del panel y de sus dominios (Caddy)"
sed "s#{{PANEL}}#$PANEL#g; s#{{PORT}}#$PORT#g; s#{{SITES}}#$SITES#g" deploy/Caddyfile > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl enable caddy >/dev/null 2>&1
systemctl reload caddy 2>/dev/null || systemctl restart caddy
if command -v ufw >/dev/null && ufw status | grep -q active; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi

for i in $(seq 1 30); do curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break; sleep 1; done
curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null || { echo "El servicio no arrancó. Revise: journalctl -u webfactory -n 50"; exit 1; }

USERS="$(sudo -u webfactory -H bash -c "set -a; . $APP/.env; set +a; node --disable-warning=ExperimentalWarning -e \"import('./src/db/index.js').then(m=>{m.openDb();console.log(m.q.get('SELECT COUNT(*) n FROM users').n)})\"" 2>/dev/null || echo 0)"
echo
echo "════════════════════════════════════════════════════════════════════"
echo "  ✅ WebFactory AI está instalado."
echo
if [ "$USERS" = "0" ] && [ -n "$SETUP_TOKEN" ]; then
  echo "  Abra este enlace para crear su usuario y seguir el asistente:"
  echo
  echo "     https://$PANEL/?setup=$SETUP_TOKEN"
else
  echo "  Panel: https://$PANEL"
fi
echo
echo "  IP del servidor (para el DNS de sus dominios): $PUBLIC_IP"
echo "  Guarde una copia de $APP/.env (contiene la clave MASTER_KEY)."
echo "  La primera carga puede tardar ~30 s mientras se emite el certificado HTTPS."
echo "════════════════════════════════════════════════════════════════════"
