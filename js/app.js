import { ASTRO } from "./config.js";
import { escapeHtml, renderTopicText } from "./formula.js";
import { startBackground } from "./background.js";
import { fitGlassText } from "./glass-fit.js?v=fix5";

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

async function loadRemote() {
  const attempts = [];
  const track = (base) => {
    const attempt = abortAfter(8000);
    return fetchFromBase(base, attempt.signal).finally(attempt.cancel);
  };
  if (ASTRO.mirror) attempts.push(track(ASTRO.mirror));
  if (ASTRO.pages) attempts.push(track(ASTRO.pages));
  if (ASTRO.repo) {
    const ref = ASTRO.ref || "main";
    attempts.push(track(`https://raw.githubusercontent.com/${ASTRO.repo}/${ref}/`));
  }
  if (!attempts.length) throw new Error("unconfigured");
  return Promise.any(attempts);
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

function clearPreloads() {
  document.querySelectorAll("link[data-lesson-preload]").forEach((node) => node.remove());
}

function preloadLessonImages(lesson) {
  clearPreloads();
  lesson.topics.forEach((topic, index) => {
    const url = resolveImage(topic.image);
    if (!url) return;
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "image";
    link.href = url;
    link.dataset.lessonPreload = "1";
    if (index === 0) link.fetchPriority = "high";
    document.head.appendChild(link);
    const warm = new Image();
    if (index === 0) warm.fetchPriority = "high";
    warm.decoding = "async";
    warm.src = url;
  });
}

function markImages(root) {
  root.querySelectorAll(".shot img").forEach((img) => {
    const ready = () => {
      if (img.naturalWidth) {
        img.closest(".shot").style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
      }
      img.classList.add("is-ready");
      img.closest(".shot").classList.add("is-ready");
    };
    if (img.complete && img.naturalWidth) ready();
    else img.addEventListener("load", ready, { once: true });
  });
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
      <section class="empty material">
        <h2>Пока нет уроков</h2>
        <p>Новая тема появится здесь после обновления.</p>
      </section>`;
    return;
  }

  preloadLessonImages(lesson);

  state.currentId = lesson.id;
  const archived = newest && lesson.id !== newest.id;
  subtitle.textContent = archived ? `Архив · ${formatDate(lesson.date)}` : formatDate(lesson.date);
  back.hidden = !archived;

  feed.innerHTML = lesson.topics.map((topic, index) => {
    const image = resolveImage(topic.image);
    const priority = index === 0 ? "high" : "auto";
    const figure = image
      ? `<figure>
          <div class="shot">
            <img src="${escapeHtml(image)}" alt="${escapeHtml(topic.title)}" loading="eager" fetchpriority="${priority}" decoding="async">
          </div>
          ${topic.imageCredit ? `<figcaption>Источник: ${escapeHtml(topic.imageCredit)}</figcaption>` : ""}
        </figure>`
      : "";
    return `
      <article class="card material" style="--i:${index}">
        <div class="card-body">
          ${figure}
          <div class="card-copy">
            <h2>${escapeHtml(topic.title)}</h2>
            <div class="topic-text">${renderTopicText(topic.text)}</div>
          </div>
        </div>
      </article>`;
  }).join("");
  markImages(feed);
  fitGlassText(feed);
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
    <section class="empty material">
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(text)}</p>
    </section>`;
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
  $("refresh").addEventListener("click", (event) => {
    const button = event.currentTarget;
    button.classList.remove("is-pressed");
    void button.offsetWidth;
    button.classList.add("is-pressed");
    refreshFromNetwork(true);
  });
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

  // The header keeps one size while scrolling. Shrinking it mid-scroll changed the
  // scroll height, and the browser's scroll anchoring then threw the page back up.

  const handle = document.querySelector(".sheet-handle");
  let startY = 0;
  handle.addEventListener("pointerdown", (event) => {
    startY = event.clientY;
  });
  handle.addEventListener("pointerup", (event) => {
    if (event.clientY - startY > 48) closeHistory();
  });
}

startBackground();
bindUi();
refreshFromNetwork(false);
