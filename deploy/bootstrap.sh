#!/usr/bin/env bash
# WebFactory AI — instalación/actualización en un comando desde GitHub (VPS Ubuntu de Hostinger).
#
# Repositorio público:
#   curl -fsSL https://raw.githubusercontent.com/adrianalexandersantos-bit/Fabrica-de-web-sites/main/deploy/bootstrap.sh | bash
# Repositorio privado (token de GitHub de solo lectura, ver docs/DEPLOY.md):
#   export GITHUB_TOKEN=github_pat_...
#   curl -fsSL -H "Authorization: Bearer $GITHUB_TOKEN" https://raw.githubusercontent.com/adrianalexandersantos-bit/Fabrica-de-web-sites/main/deploy/bootstrap.sh | bash
# Opciones del instalador al final:  ... | bash -s -- --panel panel.su-dominio.com
#
# Volver a ejecutarlo actualiza a la última versión (conserva .env, datos y sitios).
set -euo pipefail
REPO="${WF_REPO:-adrianalexandersantos-bit/Fabrica-de-web-sites}"
BRANCH="${WF_BRANCH:-main}"
SRC="${WF_SRC:-/opt/webfactory-src}"

[ "$(id -u)" = 0 ] || { echo "Ejecute como root."; exit 1; }
export HOME="${HOME:-/root}"
command -v git >/dev/null || { apt-get -o DPkg::Lock::Timeout=900 update -qq && DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=900 install -y -qq git >/dev/null; }

URL="${WF_REPO_URL:-https://github.com/$REPO.git}"
AUTH=()
if [ -n "${GITHUB_TOKEN:-}" ]; then
  # El token se pasa sólo en esta orden; no queda guardado en la configuración de git.
  AUTH=(-c "http.https://github.com/.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GITHUB_TOKEN" | base64 -w0)")
fi

if [ -d "$SRC/.git" ]; then
  echo "▶ Actualizando $REPO ($BRANCH)"
  git "${AUTH[@]}" -C "$SRC" fetch --depth 1 origin "$BRANCH"
  git -C "$SRC" reset --hard FETCH_HEAD
else
  echo "▶ Descargando $REPO ($BRANCH)"
  rm -rf "$SRC"
  git "${AUTH[@]}" clone --depth 1 --branch "$BRANCH" "$URL" "$SRC"
fi

exec bash "$SRC/deploy/install.sh" "$@"
