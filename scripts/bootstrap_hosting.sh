#!/usr/bin/env bash
# One-time deploy. Daily lessons do not run this script.
# Requires GitHub CLI already logged in: gh auth login
set -euo pipefail
cd "$(dirname "$0")/.."

command -v gh >/dev/null
gh auth status >/dev/null

OWNER="$(gh api user --jq .login)"
APP_NAME="${ASTRO_APP_REPO:-astro-lessons}"
CONTENT_NAME="${ASTRO_CONTENT_REPO:-astro-lessons-content}"
APP_REPO="$OWNER/$APP_NAME"
CONTENT_REPO="$OWNER/$CONTENT_NAME"
PAGES_APP="https://${OWNER}.github.io/${APP_NAME}/"
PAGES_CONTENT="https://${OWNER}.github.io/${CONTENT_NAME}/"

python3 - << PY
import os
import re
from pathlib import Path
path = Path("js/config.js")
text = path.read_text(encoding="utf-8")
text = re.sub(r'repo:\s*"[^"]*"', 'repo: "${CONTENT_REPO}"', text, count=1)
text = re.sub(r'pages:\s*"[^"]*"', 'pages: "${PAGES_CONTENT}"', text, count=1)
path.write_text(text, encoding="utf-8")
print(path.read_text(encoding="utf-8"))
PY

create_repo() {
  local name="$1"
  local description="$2"
  if gh repo view "$name" >/dev/null 2>&1; then
    echo "Репозиторий $name уже есть."
  else
    gh repo create "$name" --public --description "$description"
  fi
}

enable_pages() {
  local name="$1"
  if gh api "repos/${name}/pages" >/dev/null 2>&1; then
    echo "Pages уже включены: $name"
    return
  fi
  gh api --method POST "repos/${name}/pages" --input - <<EOF
{"build_type":"legacy","source":{"branch":"main","path":"/"}}
EOF
}

push_tree() {
  local name="$1"
  local source="$2"
  local work
  work="$(mktemp -d)"
  # shellcheck disable=SC2086
  tar -C "$source" --exclude .git -cf - . | tar -C "$work" -xf -
  git -C "$work" init -b main
  git -C "$work" add -A
  git -C "$work" -c user.name="Astro Lessons" -c user.email="lessons@users.noreply.github.com" commit -m "Публикация"
  git -C "$work" -c "http.extraheader=AUTHORIZATION: bearer $(gh auth token)" remote add origin "https://github.com/${name}.git"
  git -C "$work" -c "http.extraheader=AUTHORIZATION: bearer $(gh auth token)" push -u origin main
  rm -rf "$work"
}

create_repo "$CONTENT_REPO" "Уроки астрофизики: data/topics.json и картинки"
create_repo "$APP_REPO" "Уроки астрофизики"

APP_TMP="$(mktemp -d)"
tar -C . --exclude .git --exclude screenshots -cf - . | tar -C "$APP_TMP" -xf -
push_tree "$CONTENT_REPO" "content"
push_tree "$APP_REPO" "$APP_TMP"
rm -rf "$APP_TMP"

enable_pages "$CONTENT_REPO"
enable_pages "$APP_REPO"

mkdir -p "${HOME}/.config/astro-lessons"
chmod 700 "${HOME}/.config/astro-lessons"
ENV_FILE="${HOME}/.config/astro-lessons/env"
if [[ ! -f "$ENV_FILE" ]]; then
  cat > "$ENV_FILE" <<EOF
ASTRO_CONTENT_GIT_URL=https://github.com/${CONTENT_REPO}.git
ASTRO_CONTENT_REPO=${CONTENT_REPO}
ASTRO_CONTENT_REF=main
ASTRO_REQUIRE_PUBLISH=1
EOF
  chmod 600 "$ENV_FILE"
  echo "Создан $ENV_FILE — добавьте в него GH_TOKEN."
fi

cat <<EOF

Сайт (выкладывается один раз): ${PAGES_APP}
Уроки: ${PAGES_CONTENT}data/topics.json

GitHub Pages становятся доступны через одну-две минуты.
Дальше новые уроки публикует только:
  python3 scripts/add_lesson.py урок.md папка_с_картинками
EOF
