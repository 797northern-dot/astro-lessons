const svg = () => document.getElementById("glass-defs");
let filterSerial = 0;

function supportsSvgBackdrop() {
  const ua = navigator.userAgent;
  const iOS = /iP(hone|ad|od)/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (iOS) return false;
  const safari = /Safari\//.test(ua) && !/Chrome|Chromium|Edg|OPR|CriOS|FxiOS|EdgiOS/.test(ua);
  if (safari || /Firefox\//.test(ua)) return false;
  return CSS.supports("backdrop-filter", 'url("#x")') || CSS.supports("-webkit-backdrop-filter", 'url("#x")');
}

export function enhanceGlass(root = document) {
  const nodes = [];
  if (root.nodeType === 1 && root.classList.contains("glass")) nodes.push(root);
  root.querySelectorAll?.(".glass")?.forEach((node) => nodes.push(node));
  nodes.forEach(setupGlass);
  collectFilters();
}

function setupGlass(el) {
  if (el.dataset.glassReady === "1") {
    paintFilter(el);
    return;
  }
  el.dataset.glassReady = "1";
  const filter = document.createElement("div");
  filter.className = "glass-filter";
  filter.setAttribute("aria-hidden", "true");
  const sheen = document.createElement("div");
  sheen.className = "glass-sheen";
  sheen.setAttribute("aria-hidden", "true");
  const rim = document.createElement("div");
  rim.className = "glass-rim";
  rim.setAttribute("aria-hidden", "true");
  el.prepend(rim, sheen, filter);
  paintFilter(el);
  if (typeof ResizeObserver === "function") {
    let timer = 0;
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => paintFilter(el), 80);
    });
    observer.observe(el);
  }
}

function paintFilter(el) {
  if (!document.documentElement.classList.contains("svg-backdrop")) return;
  const layer = el.querySelector(".glass-filter");
  if (!layer) return;
  const width = Math.round(el.offsetWidth);
  const height = Math.round(el.offsetHeight);
  if (width < 4 || height < 4) return;
  const radius = radiusOf(el, width, height);
  const key = `${width}x${height}x${Math.round(radius)}`;
  if (layer.dataset.mapKey === key) return;
  layer.dataset.mapKey = key;
  const id = layer.dataset.filterId || `lg-${filterSerial += 1}`;
  layer.dataset.filterId = id;
  const map = displacementMap(width, height, radius);
  const defs = svg();
  let filter = defs.querySelector(`#${id}`);
  if (!filter) {
    filter = document.createElementNS("http://www.w3.org/2000/svg", "filter");
    filter.id = id;
    filter.setAttribute("x", "0");
    filter.setAttribute("y", "0");
    filter.setAttribute("width", "100%");
    filter.setAttribute("height", "100%");
    filter.setAttribute("color-interpolation-filters", "sRGB");
    filter.setAttribute("filterUnits", "objectBoundingBox");
    filter.setAttribute("primitiveUnits", "userSpaceOnUse");
    filter.innerHTML = `
      <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="blurred"></feGaussianBlur>
      <feImage result="map" preserveAspectRatio="none"></feImage>
      <feDisplacementMap in="blurred" in2="map" scale="46" xChannelSelector="R" yChannelSelector="G"></feDisplacementMap>
    `;
    defs.appendChild(filter);
  }
  const image = filter.querySelector("feImage");
  image.setAttribute("href", map);
  image.setAttribute("x", "0");
  image.setAttribute("y", "0");
  image.setAttribute("width", String(width));
  image.setAttribute("height", String(height));
  const scale = Math.max(16, Math.min(width, height) * 0.09);
  filter.querySelector("feDisplacementMap").setAttribute("scale", scale.toFixed(1));
  const effect = `blur(16px) saturate(1.7) url("#${id}")`;
  layer.style.backdropFilter = effect;
  layer.style.webkitBackdropFilter = effect;
}

function radiusOf(el, width, height) {
  const raw = getComputedStyle(el).borderTopLeftRadius || "28px";
  if (raw.includes("%")) return Math.min(width, height) / 2;
  return parseFloat(raw) || 28;
}

function displacementMap(width, height, radius) {
  const maxEdge = 260;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const cw = Math.max(8, Math.round(width * scale));
  const ch = Math.max(8, Math.round(height * scale));
  const rad = Math.max(0, Math.min(radius * scale, Math.min(cw, ch) / 2));
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const image = ctx.createImageData(cw, ch);
  const data = image.data;
  const heightField = new Float32Array(cw * ch);
  const bezel = Math.max(8, Math.min(cw, ch) * 0.18);

  const sdf = (px, py) => {
    const x = px - cw / 2;
    const y = py - ch / 2;
    const qx = Math.abs(x) - (cw / 2 - rad);
    const qy = Math.abs(y) - (ch / 2 - rad);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
  };

  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      const dist = -sdf(x + 0.5, y + 0.5);
      let h = 0;
      if (dist > 0) {
        if (dist >= bezel) h = 1;
        else {
          const t = dist / bezel;
          h = 1 - (1 - t) ** 2.4;
        }
      }
      heightField[y * cw + x] = h;
    }
  }

  for (let y = 0; y < ch; y += 1) {
    for (let x = 0; x < cw; x += 1) {
      const xm = heightField[y * cw + Math.max(0, x - 1)];
      const xp = heightField[y * cw + Math.min(cw - 1, x + 1)];
      const ym = heightField[Math.max(0, y - 1) * cw + x];
      const yp = heightField[Math.min(ch - 1, y + 1) * cw + x];
      const nx = xp - xm;
      const ny = yp - ym;
      const pixel = (y * cw + x) * 4;
      data[pixel] = clamp(128 + nx * 150);
      data[pixel + 1] = clamp(128 + ny * 150);
      data[pixel + 2] = 128;
      data[pixel + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

function clamp(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function collectFilters() {
  const defs = svg();
  if (!defs) return;
  defs.querySelectorAll("filter").forEach((filter) => {
    if (!document.querySelector(`[data-filter-id="${filter.id}"]`)) filter.remove();
  });
}

export function bindSheen() {
  const root = document.documentElement;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let px = 0.78;
  let py = 0.08;
  let tiltX = 0;
  let tiltY = 0;

  const apply = () => {
    const x = Math.min(0.96, Math.max(0.04, 0.58 + tiltX * 0.22 + (px - 0.5) * 0.36));
    const y = Math.min(0.9, Math.max(0, 0.02 + tiltY * 0.18 + py * 0.22));
    root.style.setProperty("--sheen-x", `${(x * 100).toFixed(2)}%`);
    root.style.setProperty("--sheen-y", `${(y * 100).toFixed(2)}%`);
    root.style.setProperty("--rim", `${(208 + (x - 0.5) * 46).toFixed(1)}deg`);
  };
  apply();
  if (reduce) return;

  window.addEventListener("pointermove", (event) => {
    px = event.clientX / Math.max(1, window.innerWidth);
    py = event.clientY / Math.max(1, window.innerHeight);
    apply();
  }, { passive: true });

  const scroller = document.getElementById("main");
  scroller?.addEventListener("scroll", () => {
    const max = scroller.scrollHeight - scroller.clientHeight;
    py = max > 0 ? scroller.scrollTop / max : 0;
    apply();
  }, { passive: true });

  window.addEventListener("deviceorientation", (event) => {
    if (event.gamma == null) return;
    tiltX = Math.max(-1, Math.min(1, event.gamma / 32));
    tiltY = Math.max(-1, Math.min(1, ((event.beta || 0) - 40) / 38));
    apply();
  });

  window.addEventListener("pointerdown", () => {
    const orientation = window.DeviceOrientationEvent;
    if (orientation && typeof orientation.requestPermission === "function") {
      orientation.requestPermission().catch(() => {});
    }
  }, { once: true });
}

export function enableGlass() {
  if (supportsSvgBackdrop()) document.documentElement.classList.add("svg-backdrop");
  enhanceGlass(document);
  bindSheen();
}
