import { ASTRO } from "./config.js";
import { escapeHtml, renderTopicText } from "./formula.js";
import { startBackground } from "./background.js";
import { fitGlassText } from "./glass-fit.js?v=fix6";

const $ = (id) => document.getElementById(id);

const TABS = ["lesson", "sections", "history"];

const LEVEL1_PARTS = [
  { id: "part-1", title: "Часть 1. Излучение, механика и СТО", from: 1, to: 8 },
  { id: "part-2", title: "Часть 2. Звёзды: атмосферы, строение и энергия", from: 9, to: 17 },
  { id: "part-3", title: "Часть 3. Межзвёздная среда и эволюция звёзд", from: 18, to: 26 },
  { id: "part-4", title: "Часть 4. Компактные объекты и гравитационные волны", from: 27, to: 34 },
  { id: "part-5", title: "Часть 5. Планетные системы и Млечный Путь", from: 35, to: 40 },
  { id: "part-6", title: "Часть 6. Галактики, тёмная материя и АЯГ", from: 41, to: 47 },
  { id: "part-7", title: "Часть 7. Космология и астрофизика высоких энергий", from: 48, to: 60 },
];

const state = {
  lessons: [],
  currentId: null,
  activeTab: "lesson",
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
    link.crossOrigin = "anonymous";
    link.dataset.lessonPreload = "1";
    if (index === 0) link.fetchPriority = "high";
    document.head.appendChild(link);
    const warm = new Image();
    if (index === 0) warm.fetchPriority = "high";
    warm.crossOrigin = "anonymous";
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

function renderActiveView() {
  if (state.activeTab === "sections") return renderSectionsView();
  if (state.activeTab === "history") return renderHistoryView();
  return renderLessonView();
}

function renderLessonView() {
  const feed = $("feed");
  const lesson = state.lessons.find((item) => item.id === state.currentId) || state.lessons[0];
  const newest = state.lessons[0];
  const titleEl = $("page-title");
  const subtitle = $("subtitle");
  const back = $("back-newest");

  titleEl.textContent = "Астрофизика";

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
  subtitle.textContent = archived
    ? `Урок ${lesson.id} · ${formatDate(lesson.date)}`
    : `Урок ${lesson.id} · ${formatDate(lesson.date)}`;
  back.hidden = !archived;

  // Chronological order (ascending by id) for prev/next buttons
  const byId = [...state.lessons].sort((a, b) => a.id - b.id);
  const pos = byId.findIndex((item) => item.id === lesson.id);
  const prevLesson = pos > 0 ? byId[pos - 1] : null;
  const nextLesson = pos >= 0 && pos < byId.length - 1 ? byId[pos + 1] : null;

  const cardsHtml = lesson.topics.map((topic, index) => {
    const image = resolveImage(topic.image);
    const priority = index === 0 ? "high" : "auto";
    const figure = image
      ? `<figure>
          <div class="shot">
            <img src="${escapeHtml(image)}" alt="${escapeHtml(topic.title)}" crossorigin="anonymous" loading="eager" fetchpriority="${priority}" decoding="async">
          </div>
          ${topic.imageCredit ? `<figcaption>Источник: ${escapeHtml(topic.imageCredit)}</figcaption>` : ""}
        </figure>`
      : "";
    return `
      <article class="card material" data-topic-index="${index}" style="--i:${index}">
        <div class="card-body">
          ${figure}
          <div class="card-copy">
            <h2>${escapeHtml(topic.title)}</h2>
            <div class="topic-text">${renderTopicText(topic.text)}</div>
          </div>
        </div>
      </article>`;
  }).join("");

  const navHtml = byId.length > 1
    ? `<nav class="lesson-nav" aria-label="Навигация по урокам">
        <button type="button" class="pill material" data-nav-lesson="${prevLesson ? prevLesson.id : ""}" ${prevLesson ? "" : "disabled"}>
          ← ${prevLesson ? `Урок ${prevLesson.id}` : "Начало"}
        </button>
        <button type="button" class="pill material" data-nav-lesson="${nextLesson ? nextLesson.id : ""}" ${nextLesson ? "" : "disabled"}>
          ${nextLesson ? `Урок ${nextLesson.id}` : "Новейший"} →
        </button>
      </nav>`
    : "";

  feed.innerHTML = cardsHtml + navHtml;
  markImages(feed);
  fitGlassText(feed);
}

function renderSectionsView() {
  const feed = $("feed");
  $("page-title").textContent = "Разделы";
  $("back-newest").hidden = true;

  const byId = [...state.lessons].sort((a, b) => a.id - b.id);
  const level1Topics = [];
  const level2Lessons = [];

  for (const lesson of byId) {
    if (lesson.id <= 12) {
      lesson.topics.forEach((topic, topicIndex) => {
        const globalNum = (lesson.id - 1) * 5 + topicIndex + 1;
        level1Topics.push({
          num: globalNum,
          title: topic.title,
          lessonId: lesson.id,
          topicIndex,
        });
      });
    } else {
      level2Lessons.push(lesson);
    }
  }

  $("subtitle").textContent = `Уровень 1 (Части 1–7) и Уровень 2 (Практикум и ядерная физика)`;

  const partCards = LEVEL1_PARTS.map((part, idx) => {
    const items = level1Topics.filter((t) => t.num >= part.from && t.num <= part.to);
    if (!items.length) return "";
    const rows = items.map((item) => `
      <button type="button" class="section-topic-btn" data-jump-lesson="${item.lessonId}" data-jump-topic="${item.topicIndex}">
        <span class="section-topic-title">${item.num}. ${escapeHtml(item.title)}</span>
        <span class="section-topic-badge">Урок ${item.lessonId}</span>
      </button>`).join("");
    return `
      <section class="card section-card material" style="--i:${idx}">
        <div class="section-head">
          <h2>${escapeHtml(part.title)}</h2>
          <span class="section-meta">${items.length} тем</span>
        </div>
        <div class="section-topics">${rows}</div>
      </section>`;
  }).filter(Boolean).join("");

  let level2Html = "";
  if (level2Lessons.length > 0) {
    const rows = level2Lessons.flatMap((lesson) =>
      lesson.topics.map((topic, topicIndex) => `
        <button type="button" class="section-topic-btn" data-jump-lesson="${lesson.id}" data-jump-topic="${topicIndex}">
          <span class="section-topic-title">${escapeHtml(topic.title)}</span>
          <span class="section-topic-badge">Урок ${lesson.id}</span>
        </button>`)
    ).join("");
    level2Html = `
      <section class="card section-card material" style="--i:7">
        <div class="section-head">
          <h2>Уровень 2. Практикум, олимпиадные задачи и ядерная физика</h2>
          <span class="section-meta">${level2Lessons.length} ур.</span>
        </div>
        <div class="section-topics">${rows}</div>
      </section>`;
  } else {
    level2Html = `
      <section class="card section-card material" style="--i:7">
        <div class="section-head">
          <h2>Уровень 2. Практикум и ядерная физика</h2>
          <span class="section-meta">Уроки 13–19</span>
        </div>
        <p class="section-note">Олимпиадные задачи по астрофизике и раздел ядерной физики (раз в 3 дня). Новые уроки появятся здесь после нажатия кнопки обновления.</p>
      </section>`;
  }

  feed.innerHTML = partCards + level2Html;
}

function renderHistoryView() {
  const feed = $("feed");
  $("page-title").textContent = "История";
  $("back-newest").hidden = true;
  $("subtitle").textContent = state.lessons.length
    ? `Всего уроков: ${state.lessons.length}`
    : "Пока нет уроков";

  if (!state.lessons.length) {
    feed.innerHTML = `
      <section class="empty material">
        <h2>История пуста</h2>
        <p>Нажмите кнопку обновления, чтобы загрузить уроки.</p>
      </section>`;
    return;
  }

  const items = state.lessons.map((lesson) => {
    const titles = lesson.topics.map((topic) => topic.title).join(" · ");
    const current = lesson.id === state.currentId ? " is-current" : "";
    return `
      <button type="button" class="history-item${current}" data-jump-lesson="${lesson.id}">
        <span class="history-top">
          <span class="history-date">${escapeHtml(formatDate(lesson.date))}</span>
          <span class="history-badge">Урок ${lesson.id}</span>
        </span>
        <span class="history-topics">${escapeHtml(titles)}</span>
      </button>`;
  }).join("");

  feed.innerHTML = `<section class="card history-card material" style="--i:0">${items}</section>`;
}

function showMessage(title, text) {
  $("page-title").textContent = "Астрофизика";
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

function setLoading(on) {
  state.loading = on;
  const btn = $("refresh");
  btn.classList.toggle("is-loading", on);
  btn.disabled = on;
}

async function refreshFromNetwork(manual) {
  if (state.loading) return;
  setLoading(true);
  try {
    const { lessons: raw, base } = await loadLessons();
    const lessons = normalize(raw);
    state.base = base;
    state.lessons = lessons;
    const newest = lessons[0];
    const key = newest ? `${newest.id}:${newest.date}:${newest.topics.length}` : "";
    const hasNew = Boolean(state.newestKey && key && key !== state.newestKey);
    state.newestKey = key;

    if (!state.currentId || hasNew) {
      state.currentId = newest ? newest.id : null;
    }
    renderActiveView();
    if (manual) {
      showToast(hasNew ? "Новый урок загружен" : "Все уроки актуальны");
    }
  } catch (err) {
    if (!state.lessons.length) {
      showMessage("Не удалось загрузить уроки", "Проверьте сеть и нажмите кнопку обновления.");
    } else if (manual) {
      showToast("Не удалось обновить");
    }
  } finally {
    setLoading(false);
  }
}

/* ── Draggable Safari-style Liquid Glass segmented bar ── */
function setThumbIndex(index, draggingTransform) {
  const bar = $("seg-bar");
  const thumb = $("seg-thumb");
  if (!bar || !thumb) return;
  if (typeof draggingTransform === "string") {
    thumb.style.transform = draggingTransform;
  } else {
    thumb.style.transform = `translate3d(${index * 100}%, 0, 0)`;
  }
  bar.querySelectorAll(".seg-tab").forEach((btn, i) => {
    const active = i === index;
    btn.classList.toggle("is-active", active);
    btn.classList.remove("is-preview");
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function setActiveTab(tab, opts = {}) {
  const index = Math.max(0, TABS.indexOf(tab));
  const changed = state.activeTab !== TABS[index];
  state.activeTab = TABS[index];
  setThumbIndex(index);
  if (changed || opts.forceRender) {
    renderActiveView();
    if (opts.scrollTop !== false) {
      $("main").scrollTo({ top: 0, behavior: opts.smooth ? "smooth" : "instant" });
    }
  }
}

function selectLesson(id, topicIndex = null) {
  state.currentId = id;
  state.activeTab = "lesson";
  setThumbIndex(0);
  renderLessonView();
  const main = $("main");
  if (topicIndex !== null && Number.isFinite(topicIndex)) {
    requestAnimationFrame(() => {
      const card = document.querySelector(`[data-topic-index="${topicIndex}"]`);
      if (card) {
        const topbarH = $("topbar").offsetHeight || 64;
        const y = card.offsetTop - topbarH - 8;
        main.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
      } else {
        main.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  } else {
    main.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function bindSegmentedBar() {
  const bar = $("seg-bar");
  const thumb = $("seg-thumb");
  const tabs = [...bar.querySelectorAll(".seg-tab")];
  if (!bar || !thumb || !tabs.length) return;

  let pointerId = null;
  let startClientX = 0;
  let grabOffset = 0;
  let moved = false;
  let previewIndex = 0;
  let trackLeft = 0;
  let segWidth = 0;
  let maxX = 0;

  const PAD = 4;

  const rubberBand = (x, min, max) => {
    if (x < min) return min - Math.min(10, (min - x) * 0.25);
    if (x > max) return max + Math.min(10, (x - max) * 0.25);
    return x;
  };

  bar.addEventListener("pointerdown", (e) => {
    if (e.button && e.button !== 0) return;
    const rect = bar.getBoundingClientRect();
    trackLeft = rect.left + PAD;
    segWidth = (rect.width - PAD * 2) / tabs.length;
    maxX = segWidth * (tabs.length - 1);

    pointerId = e.pointerId;
    startClientX = e.clientX;
    moved = false;

    const currentIndex = Math.max(0, TABS.indexOf(state.activeTab));
    const currentThumbLeft = trackLeft + currentIndex * segWidth;
    const onActiveThumb = e.clientX >= currentThumbLeft && e.clientX <= currentThumbLeft + segWidth;
    grabOffset = onActiveThumb ? e.clientX - currentThumbLeft : segWidth / 2;
    previewIndex = currentIndex;

    try { bar.setPointerCapture(e.pointerId); } catch {}
    bar.classList.add("is-dragging");
  });

  bar.addEventListener("pointermove", (e) => {
    if (pointerId === null || e.pointerId !== pointerId) return;
    if (!moved && Math.abs(e.clientX - startClientX) >= 5) {
      moved = true;
    }
    if (!moved) return;

    const rawX = e.clientX - trackLeft - grabOffset;
    const x = rubberBand(rawX, 0, maxX);
    thumb.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0) scale(1.03, 1.06)`;

    const clamped = Math.max(0, Math.min(maxX, rawX));
    const nextIdx = Math.max(0, Math.min(tabs.length - 1, Math.round(clamped / segWidth)));
    if (nextIdx !== previewIndex) {
      previewIndex = nextIdx;
      tabs.forEach((btn, i) => btn.classList.toggle("is-preview", i === previewIndex));
    }
  });

  const finishDrag = (e, cancelled) => {
    if (pointerId === null || e.pointerId !== pointerId) return;
    try { bar.releasePointerCapture(e.pointerId); } catch {}
    pointerId = null;
    bar.classList.remove("is-dragging");

    let targetIndex = Math.max(0, TABS.indexOf(state.activeTab));
    if (!cancelled) {
      if (moved) {
        targetIndex = previewIndex;
      } else {
        const tapped = e.target.closest(".seg-tab");
        if (tapped) {
          const idx = TABS.indexOf(tapped.dataset.tab);
          if (idx >= 0) targetIndex = idx;
        } else {
          const rel = (e.clientX - trackLeft) / Math.max(segWidth, 1);
          targetIndex = Math.max(0, Math.min(tabs.length - 1, Math.floor(rel)));
        }
      }
    }
    setActiveTab(TABS[targetIndex]);
  };

  bar.addEventListener("pointerup", (e) => finishDrag(e, false));
  bar.addEventListener("pointercancel", (e) => finishDrag(e, true));
}

function bindUi() {
  bindSegmentedBar();

  $("refresh").addEventListener("click", (event) => {
    const button = event.currentTarget;
    button.classList.remove("is-pressed");
    void button.offsetWidth;
    button.classList.add("is-pressed");
    refreshFromNetwork(true);
  });

  $("back-newest").addEventListener("click", () => {
    if (state.lessons[0]) selectLesson(state.lessons[0].id);
  });

  $("feed").addEventListener("click", (event) => {
    const jump = event.target.closest("[data-jump-lesson]");
    if (jump) {
      const lessonId = Number(jump.dataset.jumpLesson);
      const topicIdx = jump.dataset.jumpTopic !== undefined ? Number(jump.dataset.jumpTopic) : null;
      if (Number.isFinite(lessonId)) selectLesson(lessonId, topicIdx);
      return;
    }
    const nav = event.target.closest("[data-nav-lesson]");
    if (nav && !nav.disabled && nav.dataset.navLesson) {
      const lessonId = Number(nav.dataset.navLesson);
      if (Number.isFinite(lessonId)) selectLesson(lessonId);
    }
  });
}

startBackground();
bindUi();
setThumbIndex(0);
refreshFromNetwork(false);
