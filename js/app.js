import { ASTRO } from "./config.js";
import { escapeHtml, renderTopicText } from "./formula.js";
import { enableGlass, enhanceGlass } from "./glass.js";
import { startBackground } from "./background.js";

const $ = (id) => document.getElementById(id);

const state = {
  lessons: [],
  currentId: null,
  base: "",
  loading: false,
  newestKey: "",
};

function ensureSlash(url) {
  return url.endsWith("/") ? url : `${url}/`;
}

function isLocalHost() {
  return location.hostname === "localhost" || location.hostname === "127.0.0.1";
}

function abortAfter(ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, cancel: () => clearTimeout(timer) };
}

async function fetchJson(url, signal) {
  const res = await fetch(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error("format");
  return data;
}

async function fetchFromBase(base, signal) {
  const root = ensureSlash(base);
  const url = new URL("data/topics.json", root);
  url.searchParams.set("t", String(Date.now()));
  const lessons = await fetchJson(url, signal);
  return { lessons, base: root };
}

async function fetchLive(repo, ref) {
  const api = abortAfter(3200);
  let sha = "";
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(ref)}?t=${Date.now()}`,
      {
        cache: "no-store",
        signal: api.signal,
        headers: { Accept: "application/vnd.github+json" },
      },
    );
    if (res.ok) sha = (await res.json()).sha || "";
  } catch {
    sha = "";
  } finally {
    api.cancel();
  }

  const bases = sha
    ? [
      `https://fastly.jsdelivr.net/gh/${repo}@${sha}/`,
      `https://cdn.jsdelivr.net/gh/${repo}@${sha}/`,
      `https://raw.githubusercontent.com/${repo}/${sha}/`,
    ]
    : [
      `https://fastly.jsdelivr.net/gh/${repo}@${ref}/`,
      `https://cdn.jsdelivr.net/gh/${repo}@${ref}/`,
      `https://raw.githubusercontent.com/${repo}/${ref}/`,
    ];
  const cdn = abortAfter(4500);
  try {
    return await Promise.any(bases.map((base) => fetchFromBase(base, cdn.signal)));
  } finally {
    cdn.cancel();
  }
}

async function loadRemote() {
  const fresh = [];
  if (ASTRO.mirror) {
    const attempt = abortAfter(8000);
    fresh.push(fetchFromBase(ASTRO.mirror, attempt.signal).finally(attempt.cancel));
  }
  if (ASTRO.repo) fresh.push(fetchLive(ASTRO.repo, ASTRO.ref || "main"));

  let pagesPromise = null;
  if (ASTRO.pages) {
    const attempt = abortAfter(8000);
    pagesPromise = fetchFromBase(ASTRO.pages, attempt.signal).finally(attempt.cancel);
  }

  if (fresh.length) {
    try {
      return await Promise.any(fresh);
    } catch {
      /* The commit-pinned copy did not answer; use GitHub Pages. */
    }
  }
  if (pagesPromise) return pagesPromise;
  throw new Error("unconfigured");
}

async function loadLessons() {
  const override = new URLSearchParams(location.search).get("content");
  if (override) {
    const attempt = abortAfter(8000);
    try {
      return await fetchFromBase(override, attempt.signal);
    } finally {
      attempt.cancel();
    }
  }
  if (isLocalHost()) {
    const attempt = abortAfter(8000);
    try {
      return await fetchFromBase(new URL("content/", location.href).href, attempt.signal);
    } finally {
      attempt.cancel();
    }
  }
  return loadRemote();
}

function normalize(list) {
  return list
    .filter((lesson) => lesson && lesson.date && Array.isArray(lesson.topics))
    .map((lesson) => ({
      id: Number(lesson.id),
      date: String(lesson.date),
      topics: lesson.topics
        .filter((topic) => topic && topic.title)
        .map((topic) => ({
          title: String(topic.title),
          text: String(topic.text || ""),
          image: String(topic.image || ""),
          imageCredit: String(topic.imageCredit || ""),
        })),
    }))
    .filter((lesson) => Number.isFinite(lesson.id) && lesson.topics.length > 0)
    .sort((a, b) => (a.date === b.date ? b.id - a.id : a.date < b.date ? 1 : -1));
}

function formatDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, day));
}

function resolveImage(src) {
  if (!src) return "";
  if (/^https?:\/\//i.test(src)) return src;
  return new URL(src.replace(/^\//, ""), state.base).href;
}

function renderFeed() {
  const feed = $("feed");
  const lesson = state.lessons.find((item) => item.id === state.currentId) || state.lessons[0];
  const newest = state.lessons[0];
  const subtitle = $("subtitle");
  const back = $("back-newest");

  if (!lesson) {
    subtitle.textContent = "";
    back.hidden = true;
    feed.innerHTML = `
      <section class="empty glass">
        <h2>Пока нет уроков</h2>
        <p>Новая тема появится здесь после обновления.</p>
      </section>`;
    enhanceGlass(feed);
    return;
  }

  state.currentId = lesson.id;
  const archived = newest && lesson.id !== newest.id;
  subtitle.textContent = archived ? `Архив · ${formatDate(lesson.date)}` : formatDate(lesson.date);
  back.hidden = !archived;

  feed.innerHTML = lesson.topics.map((topic) => {
    const image = resolveImage(topic.image);
    const figure = image
      ? `<figure>
          <img src="${escapeHtml(image)}" alt="${escapeHtml(topic.title)}">
          ${topic.imageCredit ? `<figcaption>Источник: ${escapeHtml(topic.imageCredit)}</figcaption>` : ""}
        </figure>`
      : "";
    return `
      <article class="card glass">
        <div class="card-body">
          ${figure}
          <div class="card-copy">
            <h2>${escapeHtml(topic.title)}</h2>
            <div class="topic-text">${renderTopicText(topic.text)}</div>
          </div>
        </div>
      </article>`;
  }).join("");
  enhanceGlass(feed);
  renderHistory();
}

function renderHistory() {
  const list = $("history-list");
  list.innerHTML = state.lessons.map((lesson) => {
    const titles = lesson.topics.map((topic) => topic.title).join(" · ");
    const current = lesson.id === state.currentId ? " is-current" : "";
    return `
      <button type="button" class="history-item${current}" data-id="${lesson.id}">
        <span class="history-date">${escapeHtml(formatDate(lesson.date))}</span>
        <span class="history-topics">${escapeHtml(titles)}</span>
      </button>`;
  }).join("");
}

function showMessage(title, text) {
  $("subtitle").textContent = "";
  $("back-newest").hidden = true;
  $("feed").innerHTML = `
    <section class="empty glass">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(text)}</p>
    </section>`;
  enhanceGlass($("feed"));
}

let toastTimer = 0;
function showToast(text) {
  const toast = $("toast");
  toast.querySelector(".toast-text").textContent = text;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function applyLessons(payload) {
  state.lessons = normalize(payload.lessons);
  state.base = payload.base;
  if (!state.lessons.length) {
    state.currentId = null;
    state.newestKey = "";
    renderFeed();
    return;
  }
  state.currentId = state.lessons[0].id;
  state.newestKey = JSON.stringify(state.lessons[0]);
  renderFeed();
  $("main").scrollTo({ top: 0, behavior: "auto" });
}

async function refreshFromNetwork(announce) {
  if (state.loading) return;
  state.loading = true;
  const button = $("refresh");
  button.classList.add("is-loading");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  const previous = state.newestKey;
  try {
    const payload = await loadLessons();
    const lessons = normalize(payload.lessons);
    const nextKey = lessons[0] ? JSON.stringify(lessons[0]) : "";
    state.base = payload.base;
    state.lessons = lessons;
    state.currentId = lessons[0] ? lessons[0].id : null;
    state.newestKey = nextKey;
    renderFeed();
    $("main").scrollTo({ top: 0, behavior: "smooth" });
    if (announce) showToast(!previous || previous !== nextKey ? "Новая тема" : "Новых тем пока нет");
  } catch {
    if (announce) showToast("Не удалось обновить");
    else if (!state.lessons.length) {
      showMessage("Не удалось загрузить уроки", "Проверьте сеть и нажмите «Обновить».");
    }
  } finally {
    state.loading = false;
    button.classList.remove("is-loading");
    button.disabled = false;
    button.setAttribute("aria-busy", "false");
  }
}

function openHistory() {
  if (window.matchMedia("(min-width: 980px)").matches) return;
  $("history").classList.add("open");
  $("history").setAttribute("aria-modal", "true");
  $("scrim").classList.add("show");
  document.body.classList.add("sheet-open");
  $("history-close").focus();
}

function closeHistory() {
  $("history").classList.remove("open");
  $("history").setAttribute("aria-modal", "false");
  $("scrim").classList.remove("show");
  document.body.classList.remove("sheet-open");
}

function selectLesson(id) {
  state.currentId = id;
  renderFeed();
  closeHistory();
  $("main").scrollTo({ top: 0, behavior: "smooth" });
}

function bindUi() {
  $("refresh").addEventListener("click", () => refreshFromNetwork(true));
  $("history-open").addEventListener("click", openHistory);
  $("history-close").addEventListener("click", closeHistory);
  $("scrim").addEventListener("click", closeHistory);
  $("back-newest").addEventListener("click", () => {
    if (state.lessons[0]) selectLesson(state.lessons[0].id);
  });
  $("history-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-id]");
    if (!button) return;
    selectLesson(Number(button.dataset.id));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeHistory();
  });

  const main = $("main");
  main.addEventListener("scroll", () => {
    $("topbar").classList.toggle("compact", main.scrollTop > 28);
  }, { passive: true });

  const handle = document.querySelector(".sheet-handle");
  let startY = 0;
  handle.addEventListener("pointerdown", (event) => {
    startY = event.clientY;
  });
  handle.addEventListener("pointerup", (event) => {
    if (event.clientY - startY > 48) closeHistory();
  });
}

enableGlass();
startBackground();
bindUi();
refreshFromNetwork(false);
