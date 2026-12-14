// Keeps text optically centred inside the glass of the formula pills and the "Запомни" blocks.
// 1) Vertical: the gap above the capital letters and the gap below the baseline are made equal.
//    It is measured on the real layout (the baseline of the first and the last line), so it holds
//    for any system font, SF on iPhone included.
// 2) A formula that wraps onto several lines is shrunk to its longest line, so no empty strip is
//    left on the right; its lines are centred.
const probe = document.createElement("canvas").getContext("2d");
const DEFAULT_FONT = "10px sans-serif";

function capHeight(cs) {
  probe.font = DEFAULT_FONT;
  probe.font = cs.fontStyle + " " + cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
  if (probe.font === DEFAULT_FONT) return 0;
  return probe.measureText("H").actualBoundingBoxAscent || 0;
}

function baselineMark() {
  const mark = document.createElement("span");
  mark.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline;pointer-events:none";
  return mark;
}

// (space above the capitals of the first line) - (space under the baseline of the last line), in px.
function imbalance(host) {
  const cap = capHeight(getComputedStyle(host));
  if (!cap) return 0;
  const first = [...host.childNodes].find((n) => n.nodeName !== "CANVAS" && !(n.nodeType === 1 && n.hidden));
  if (!first) return 0;
  const a = baselineMark();
  const b = baselineMark();
  host.insertBefore(a, first);
  host.appendChild(b);
  const box = host.getBoundingClientRect();
  const scale = host.offsetHeight ? box.height / host.offsetHeight : 1;
  const top = (a.getBoundingClientRect().bottom - box.top) / scale - cap;
  const bottom = (box.bottom - b.getBoundingClientRect().bottom) / scale;
  a.remove();
  b.remove();
  return top - bottom;
}

function longestLine(host) {
  // Longest line of text in css px (transforms of the card's entrance animation are divided out).
  const box = host.getBoundingClientRect();
  const scale = host.offsetWidth ? box.width / host.offsetWidth : 1;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const lines = new Map();
  let node;
  while ((node = walker.nextNode())) {
    if (!node.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.width < 0.5) continue;
      const key = Math.round(r.top / 3);
      const line = lines.get(key) || { l: Infinity, r: -Infinity };
      line.l = Math.min(line.l, r.left);
      line.r = Math.max(line.r, r.right);
      lines.set(key, line);
    }
  }
  let max = 0;
  for (const line of lines.values()) max = Math.max(max, (line.r - line.l) / scale);
  return { max, count: lines.size };
}

function tighten(host) {
  host.style.width = "";
  const cs = getComputedStyle(host);
  const { max, count } = longestLine(host);
  if (count < 2 || !max) return; // one line: the pill already hugs its text
  const sides = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  // (+2: room so the longest line cannot wrap again at the new width)
  const want = Math.ceil(max) + 2 + (cs.boxSizing === "border-box" ? sides : 0);
  if (want < host.offsetWidth - 1) host.style.width = want + "px";
}

export function fitGlassText(root = document) {
  const hosts = [...root.querySelectorAll(".formula, .callout")];
  for (const host of root.querySelectorAll(".formula")) tighten(host);
  for (const host of hosts) host.style.setProperty("--fit-y", "0px");
  // Top padding gives up half of the imbalance to the bottom one: padding-top = P - shift, padding-bottom = P + shift.
  const shifts = hosts.map((host) => Math.max(-4, Math.min(4, imbalance(host) / 2)));
  hosts.forEach((host, i) => host.style.setProperty("--fit-y", shifts[i].toFixed(2) + "px"));
}

let timer = 0;
let lastWidth = window.innerWidth;
window.addEventListener("resize", () => {
  if (window.innerWidth === lastWidth) return; // iPhone toolbars changing height are not a re-wrap
  lastWidth = window.innerWidth;
  clearTimeout(timer);
  timer = setTimeout(() => fitGlassText(), 160);
});
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitGlassText());
