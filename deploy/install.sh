#!/usr/bin/env bash
# Instalación en un VPS de Hostinger (Ubuntu 24.04). Ejecutar como root, revisando cada paso.
set -euo pipefail
APP=/opt/webfactory-ai
id webfactory >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin webfactory
command -v node >/dev/null || { curl -fsSL https://deb.nodesource.com/setup_22.x | bash -; apt-get install -y nodejs; }
apt-get install -y nginx rsync certbot python3-certbot-nginx
mkdir -p /var/lib/webfactory /var/www/sites
chown -R webfactory:webfactory /var/lib/webfactory /var/www/sites
cd "$APP"
sudo -u webfactory npm ci --omit=dev
# Navegador headless para las pruebas de calidad (opcional pero recomendado)
(sudo -u webfactory npm install --no-save playwright && npx playwright install-deps chromium && sudo -u webfactory npx playwright install chromium) || echo "Playwright no instalado: las pruebas en navegador quedarán desactivadas"
[ -f .env ] || { cp .env.example .env; sed -i "s/^MASTER_KEY=$/MASTER_KEY=$(openssl rand -hex 32)/; s/^SETUP_TOKEN=$/SETUP_TOKEN=$(openssl rand -hex 16)/" .env; chmod 600 .env; chown webfactory .env; echo "Revise $APP/.env (PANEL_PUBLIC_URL) y guarde una copia de MASTER_KEY"; }
sudo -u webfactory node --disable-warning=ExperimentalWarning scripts/migrate.js
cp deploy/webfactory.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now webfactory
echo "Configure nginx con deploy/nginx.conf y certbot; luego abra el panel y cree el administrador con SETUP_TOKEN."
