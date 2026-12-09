const SUB = { "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9" };
const SUP = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-", "⁺": "+" };
const GREEK = {
  ω: "\\omega", Ω: "\\Omega", α: "\\alpha", β: "\\beta", γ: "\\gamma", δ: "\\delta",
  ρ: "\\rho", π: "\\pi", μ: "\\mu", ν: "\\nu", λ: "\\lambda", σ: "\\sigma", τ: "\\tau",
  φ: "\\phi", θ: "\\theta", ε: "\\epsilon", ψ: "\\psi", Φ: "\\Phi", Δ: "\\Delta", Σ: "\\Sigma",
};
const FRAC = {
  "½": "\\frac{1}{2}", "⅓": "\\frac{1}{3}", "⅔": "\\frac{2}{3}", "¼": "\\frac{1}{4}",
  "¾": "\\frac{3}{4}", "⅕": "\\frac{1}{5}", "⅖": "\\frac{2}{5}", "⅗": "\\frac{3}{5}",
  "⅘": "\\frac{4}{5}", "⅙": "\\frac{1}{6}", "⅛": "\\frac{1}{8}",
};

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

export function looksLikeFormula(source) {
  if (!source || source.length > 80) return false;
  return /[=≈≠≤≥∼~∝]|[ωΩαβγδρπμνλστφθεψΦΔΣ☉⊙]|[₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹½⅓⅔⅖]|\\[a-zA-Z]+/.test(source);
}

export function toLatex(input) {
  let source = String(input).trim().replace(/M\s*[☉⊙]/g, "M_{\\odot}");
  let out = "";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (SUB[ch]) {
      let digits = "";
      while (i < source.length && SUB[source[i]]) {
        digits += SUB[source[i]];
        i += 1;
      }
      i -= 1;
      out += `_{${digits}}`;
      continue;
    }
    if (SUP[ch]) {
      let digits = "";
      while (i < source.length && SUP[source[i]]) {
        digits += SUP[source[i]];
        i += 1;
      }
      i -= 1;
      out += `^{${digits}}`;
      continue;
    }
    if (GREEK[ch]) { out += GREEK[ch]; continue; }
    if (FRAC[ch]) { out += FRAC[ch]; continue; }
    if (ch === "≈") { out += "\\approx "; continue; }
    if (ch === "≠") { out += "\\neq "; continue; }
    if (ch === "≤") { out += "\\leq "; continue; }
    if (ch === "≥") { out += "\\geq "; continue; }
    if (ch === "~" || ch === "∼" || ch === "≃") { out += "\\sim "; continue; }
    if (ch === "×") { out += "\\times "; continue; }
    if (ch === "·" || ch === "⋅") { out += "\\cdot "; continue; }
    if (ch === "–" || ch === "—") { out += "\\text{–}"; continue; }
    if (ch === "☉" || ch === "⊙") { out += "\\odot "; continue; }
    if (ch === ",") { out += "{,}"; continue; }
    if (/[А-Яа-яЁё]/.test(ch)) {
      let j = i;
      while (j < source.length && /[А-Яа-яЁё/]/.test(source[j])) j += 1;
      out += `\\text{${source.slice(i, j)}}`;
      i = j - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function formulaHtml(source) {
  const latex = toLatex(source);
  try {
    if (!window.katex) throw new Error("katex");
    const html = window.katex.renderToString(latex, {
      throwOnError: true,
      displayMode: false,
      output: "html",
    });
    return `<span class="formula formula-fallback">${escapeHtml(source)}</span>`;
  } catch {
    return `<span class="formula formula-fallback">${escapeHtml(source)}</span>`;
  }
}

function renderInlines(line) {
  let html = "";
  let index = 0;
  while (index < line.length) {
    const start = line.indexOf("(", index);
    if (start < 0) {
      html += escapeHtml(line.slice(index));
      break;
    }
    let end = -1, depth = 0;
    for (let k = start; k < line.length; k += 1) {
      if (line[k] === "(") depth += 1;
      else if (line[k] === ")") { depth -= 1; if (depth === 0) { end = k; break; } }
    }
    if (end < 0) {
      html += escapeHtml(line.slice(index));
      break;
    }
    const inner = line.slice(start + 1, end);
    html += escapeHtml(line.slice(index, start));
    html += looksLikeFormula(inner)
      ? `<span class="math-chunk">${formulaHtml("(" + inner + ")")}</span>`
      : escapeHtml(line.slice(start, end + 1));
    index = end + 1;
  }
  return html;
}

function isSubhead(line) {
  return line.length > 0 && line.length <= 80 && !/[.!?…]/.test(line) && !line.includes("(") && !line.includes(")");
}

export function renderTopicText(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("Запомни:")) {
      const rest = line.slice("Запомни:".length).trim();
      blocks.push(`<p class="callout"><strong>Запомни:</strong> ${renderInlines(rest)}</p>`);
      continue;
    }
    if (isSubhead(line)) {
      blocks.push(`<h3 class="subhead">${escapeHtml(line)}</h3>`);
      continue;
    }
    blocks.push(`<p>${renderInlines(line)}</p>`);
  }
  return blocks.join("");
}
