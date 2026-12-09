#!/usr/bin/env python3
"""Add or replace one lesson and publish data/topics.json plus its images.

The app shell is never deployed from here. This script only updates the
content location (a separate git repo, and optionally a Netlify site).

Usage:
  python3 scripts/add_lesson.py lesson.md images_dir
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def load_env_file() -> None:
    paths = [
        Path.home() / ".config" / "astro-lessons" / "env",
        ROOT / "scripts" / "content.env",
    ]
    for path in paths:
        if not path.is_file():
            continue
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


def parse_lesson(markdown: str, images_dir: Path) -> dict:
    text = markdown.replace("\r\n", "\n")
    if not text.startswith("---"):
        raise SystemExit("Файл урока должен начинаться со строки ---")
    parts = text.split("---", 2)
    if len(parts) < 3:
        raise SystemExit("В файле урока не закрыт блок ---")
    meta: dict[str, str] = {}
    for line in parts[1].splitlines():
        if not line.strip():
            continue
        if ":" not in line:
            raise SystemExit(f"Не понял строку в шапке: {line}")
        key, value = line.split(":", 1)
        meta[key.strip()] = value.strip()
    if "id" not in meta or "date" not in meta:
        raise SystemExit("В шапке нужны поля id и date")
    try:
        lesson_id = int(meta["id"])
    except ValueError as exc:
        raise SystemExit("id должен быть целым числом") from exc
    if not DATE_RE.match(meta["date"]):
        raise SystemExit("date должен быть в виде YYYY-MM-DD")

    topics = []
    chunks = re.split(r"(?m)^## ", parts[2].lstrip("\n"))
    for chunk in chunks:
        if not chunk.strip():
            continue
        lines = chunk.splitlines()
        title = lines[0].strip()
        if not title:
            raise SystemExit("У темы нет названия после ##")
        image = ""
        credit = ""
        body: list[str] = []
        meta_open = True
        for line in lines[1:]:
            if meta_open and not line.strip():
                continue
            if meta_open and line.startswith("image:"):
                image = line.split(":", 1)[1].strip()
                continue
            if meta_open and line.startswith("imageCredit:"):
                credit = line.split(":", 1)[1].strip()
                continue
            meta_open = False
            body.append(line)
        topic_text = "\n".join(body).strip("\n")
        if not topic_text:
            raise SystemExit(f"У темы «{title}» нет текста")
        topics.append({
            "title": title,
            "text": topic_text,
            "image": image,
            "imageCredit": credit,
            "_source": image,
        })
    if not topics:
        raise SystemExit("В уроке нет ни одной темы (строка ## Название)")
    return {"id": lesson_id, "date": meta["date"], "topics": topics, "_images": images_dir}


def compress_image(src: Path, dest: Path) -> Path:
    """Shrink lesson art to a phone-friendly JPEG, at most about 1200px wide."""
    dest = dest.with_suffix(".jpg")
    dest.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y", "-i", str(src),
        "-vf", "scale='min(1200,iw)':-2",
        "-q:v", "5",
        str(dest),
    ]
    try:
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return dest
    except (OSError, subprocess.CalledProcessError):
        print(f"ffmpeg не сжал {src.name}, файл скопирован как есть.", file=sys.stderr)
        fallback = dest.with_suffix(src.suffix.lower() if src.suffix else ".jpg")
        shutil.copyfile(src, fallback)
        return fallback


def safe_name(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", Path(name).name).strip("-")
    return cleaned or "image"


def materialize(lesson: dict, content_dir: Path) -> dict:
    images_dir = Path(lesson.pop("_images"))
    stored_topics = []
    copied: list[str] = []
    for topic in lesson["topics"]:
        source = topic.pop("_source")
        image = source
        if source and not re.match(r"^https?://", source, re.I):
            src = images_dir / source
            if not src.is_file():
                raise SystemExit(f"Нет файла картинки: {src}")
            rel = f"images/{lesson['id']}-{safe_name(source)}"
            dest = content_dir / rel
            dest = compress_image(src, dest)
            image = dest.relative_to(content_dir).as_posix()
            copied.append(image)
        stored_topics.append({
            "title": topic["title"],
            "text": topic["text"],
            "image": image,
            "imageCredit": topic["imageCredit"],
        })
    return {
        "id": lesson["id"],
        "date": lesson["date"],
        "topics": stored_topics,
        "_copied": copied,
    }


def read_topics(path: Path) -> list:
    if not path.is_file():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise SystemExit(f"{path} должен быть JSON-массивом")
    return data


def write_topics(path: Path, lessons: list) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    ordered = sorted(lessons, key=lambda item: (item.get("date", ""), int(item.get("id", 0))), reverse=True)
    path.write_text(json.dumps(ordered, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def upsert(content_dir: Path, lesson: dict) -> list[str]:
    prepared = materialize(dict(lesson), content_dir)
    copied = prepared.pop("_copied")
    path = content_dir / "data" / "topics.json"
    lessons = [item for item in read_topics(path) if int(item.get("id", -1)) != prepared["id"]]
    lessons.append(prepared)
    write_topics(path, lessons)
    return copied


def git_token() -> str:
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN") or ""
    if token:
        return token
    try:
        out = subprocess.check_output(["gh", "auth", "token"], text=True, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.CalledProcessError):
        return ""
    return out.strip()


def git_auth_args(token: str) -> list[str]:
    if not token:
        return []
    basic = base64.b64encode(f"x-access-token:{token}".encode("utf-8")).decode("ascii")
    return ["-c", f"http.extraheader=AUTHORIZATION: basic {basic}"]


def git(args: list[str], cwd: Path, token: str = "") -> None:
    cmd = ["git", *git_auth_args(token), *args]
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    subprocess.run(cmd, cwd=cwd, check=True, env=env)


def repo_slug(url: str) -> str:
    explicit = os.environ.get("ASTRO_CONTENT_REPO", "").strip()
    if explicit:
        return explicit
    match = re.search(r"github\.com[:/]([^/\s]+)/([^/\s]+?)(?:\.git)?$", url)
    if not match:
        return ""
    return f"{match.group(1)}/{match.group(2)}"


def ensure_checkout(url: str, token: str) -> Path:
    checkout = Path.home() / ".cache" / "astro-lessons-content"
    if not (checkout / ".git").exists():
        if checkout.exists():
            shutil.rmtree(checkout)
        checkout.parent.mkdir(parents=True, exist_ok=True)
        git(["clone", "--depth", "50", url, str(checkout)], checkout.parent, token)
    else:
        git(["remote", "set-url", "origin", url], checkout, token)
        git(["pull", "--ff-only"], checkout, token)
    return checkout


def publish_git(content_dir: Path, copied: list[str]) -> bool:
    url = os.environ.get("ASTRO_CONTENT_GIT_URL", "").strip()
    if not url:
        print("Публикация в git пропущена: нет ASTRO_CONTENT_GIT_URL.", file=sys.stderr)
        return False
    token = git_token()
    if url.startswith("https://") and not token and "@" not in url:
        raise SystemExit("Для https-репозитория нужен GH_TOKEN или вход gh auth login.")
    checkout = ensure_checkout(url, token)
    if checkout.resolve() != content_dir.resolve():
        target_data = checkout / "data"
        target_images = checkout / "images"
        target_data.mkdir(parents=True, exist_ok=True)
        target_images.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(content_dir / "data" / "topics.json", target_data / "topics.json")
        for rel in copied:
            src = content_dir / rel
            dest = checkout / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dest)
        for name in (".nojekyll", "_headers"):
            src = content_dir / name
            if src.is_file():
                shutil.copyfile(src, checkout / name)
        content_dir = checkout
    git(["add", "-A"], content_dir, token)
    status = subprocess.run(["git", "status", "--porcelain"], cwd=content_dir, check=True, capture_output=True, text=True)
    if not status.stdout.strip():
        print("В репозитории уроков нет новых изменений.")
        return True
    env = os.environ.copy()
    env["GIT_AUTHOR_NAME"] = env.get("GIT_AUTHOR_NAME", "Astro Lessons")
    env["GIT_AUTHOR_EMAIL"] = env.get("GIT_AUTHOR_EMAIL", "lessons@users.noreply.github.com")
    env["GIT_COMMITTER_NAME"] = env["GIT_AUTHOR_NAME"]
    env["GIT_COMMITTER_EMAIL"] = env["GIT_AUTHOR_EMAIL"]
    env["GIT_TERMINAL_PROMPT"] = "0"
    cmd = ["git", *git_auth_args(token), "commit", "-m", "Обновление уроков"]
    subprocess.run(cmd, cwd=content_dir, check=True, env=env)
    ref = os.environ.get("ASTRO_CONTENT_REF", "main")
    git(["push", "origin", f"HEAD:{ref}"], content_dir, token)
    slug = repo_slug(url)
    if slug:
        purge_jsdelivr(slug, ref, ["data/topics.json", *copied])
    print(f"Опубликовано в {url} ({ref}).")
    return True


def purge_jsdelivr(slug: str, ref: str, paths: list[str]) -> None:
    for rel in paths:
        url = f"https://purge.jsdelivr.net/gh/{slug}@{ref}/{rel}"
        try:
            with urllib.request.urlopen(url, timeout=40) as response:
                response.read()
            print(f"Сброшен кэш jsDelivr: {rel}")
        except (urllib.error.URLError, TimeoutError) as exc:
            print(f"Не удалось сбросить кэш {rel}: {exc}", file=sys.stderr)


def publish_netlify(content_dir: Path) -> bool:
    token = os.environ.get("NETLIFY_AUTH_TOKEN", "").strip()
    site = os.environ.get("NETLIFY_SITE_ID", "").strip()
    if not token or not site:
        return False
    tmp = Path(tempfile.mkdtemp(prefix="astro-content-"))
    archive = tmp / "content.zip"
    try:
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
            for path in content_dir.rglob("*"):
                if path.is_file() and ".git" not in path.parts:
                    bundle.write(path, path.relative_to(content_dir).as_posix())
        request = urllib.request.Request(
            f"https://api.netlify.com/api/v1/sites/{site}/deploys",
            data=archive.read_bytes(),
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/zip",
            },
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=120) as response:
            payload = json.loads(response.read().decode("utf-8"))
        print(f"Netlify deploy: {payload.get('deploy_ssl_url') or payload.get('ssl_url') or payload.get('id')}")
        return True
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def default_content_dir() -> Path:
    explicit = os.environ.get("ASTRO_CONTENT_DIR", "").strip()
    if explicit:
        return Path(explicit).expanduser().resolve()
    return (ROOT / "content").resolve()


def main() -> int:
    load_env_file()
    parser = argparse.ArgumentParser(description="Добавить урок астрофизики и опубликовать его")
    parser.add_argument("lesson", type=Path, help="Markdown-файл урока")
    parser.add_argument("images", type=Path, help="Папка с картинками урока")
    parser.add_argument("--content-dir", type=Path, default=None, help="Куда сложить data/ и images/")
    parser.add_argument("--dry-run", action="store_true", help="Только проверить файл и показать JSON")
    args = parser.parse_args()

    lesson_path = args.lesson.expanduser().resolve()
    images_dir = args.images.expanduser().resolve()
    if not lesson_path.is_file():
        raise SystemExit(f"Нет файла урока: {lesson_path}")
    if not images_dir.is_dir():
        raise SystemExit(f"Нет папки с картинками: {images_dir}")

    lesson = parse_lesson(lesson_path.read_text(encoding="utf-8"), images_dir)
    if args.dry_run:
        preview = json.loads(json.dumps({
            "id": lesson["id"],
            "date": lesson["date"],
            "topics": [{k: t[k] for k in ("title", "text", "image", "imageCredit")} for t in lesson["topics"]],
        }, ensure_ascii=False))
        print(json.dumps(preview, ensure_ascii=False, indent=2))
        return 0

    content_dir = (args.content_dir.expanduser().resolve() if args.content_dir else default_content_dir())
    content_dir.mkdir(parents=True, exist_ok=True)
    copied = upsert(content_dir, lesson)
    print(f"Урок {lesson['id']} ({lesson['date']}) записан в {content_dir / 'data' / 'topics.json'}")

    published = False
    if os.environ.get("ASTRO_CONTENT_GIT_URL"):
        published = publish_git(content_dir, copied) or published
    if os.environ.get("NETLIFY_AUTH_TOKEN") and os.environ.get("NETLIFY_SITE_ID"):
        published = publish_netlify(content_dir) or published
    if not published:
        print("Урок сохранён локально и не опубликован.")
        if os.environ.get("ASTRO_REQUIRE_PUBLISH") == "1":
            print("Публикация обязательна, но не выполнена.", file=sys.stderr)
            return 2
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except subprocess.CalledProcessError as exc:
        print(f"Команда завершилась с ошибкой: {exc.returncode}", file=sys.stderr)
        raise SystemExit(2) from exc
