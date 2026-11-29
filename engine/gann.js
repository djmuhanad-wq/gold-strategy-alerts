/* Gann Square of 9: one full turn (360°) adds 2 to the square root,
   so an angle θ moves the root by θ / 180. */
const GANN_KEY = "gs_gann";
const NEAR_PCT = 0.0005;

function fmt(n) {
  return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function readNum(id) {
  const v = parseFloat(document.getElementById(id).value);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function levelAt(root, angle, dir) {
  const r = root + dir * (angle / 180);
  return r > 0 ? r * r : null;
}

function priceAngle(price) {
  return ((Math.sqrt(price) * 180 - 225) % 360 + 360) % 360;
}

function isStrong(angle) {
  return angle % 90 === 0;
}

function signalOf(price, current) {
  if (Math.abs(price - current) <= current * NEAR_PCT) return "wait";
  return price > current ? "sell" : "buy";
}

const SIGNAL_TEXT = { buy: "BUY", sell: "SELL", wait: "AT LEVEL" };

function badge(sig, strong) {
  return `<span class="sig ${sig}">${SIGNAL_TEXT[sig]}${strong ? " ★" : ""}</span>`;
}

function priceCell(value, cls, current, angle) {
  if (value === null) return `<td class="${cls}">—</td>`;
  const sig = signalOf(value, current);
  const tag = `<i class="tag ${sig}">${sig === "buy" ? "B" : sig === "sell" ? "S" : "="}</i>`;
  return `<td class="price ${cls}" data-v="${value}">${fmt(value)}${angle !== undefined ? tag : ""}</td>`;
}

/* levels: [{ price, label, angle }] -> Arabic trading guidance relative to current price */
let gannGuideLast = null;
const gannCards = {};
function buildGuidance(levels, current, base, baseName) {
  const valid = levels.filter((l) => l.price !== null);
  const above = valid.filter((l) => l.price > current * (1 + NEAR_PCT)).sort((a, b) => a.price - b.price);
  const below = valid.filter((l) => l.price < current * (1 - NEAR_PCT)).sort((a, b) => b.price - a.price);
  const at = valid.find((l) => Math.abs(l.price - current) <= current * NEAR_PCT);
  const name = (l) => (l.title ? `<bdi>${l.title}</bdi>` : `<bdi dir="ltr">${l.label} (${l.angle}°)</bdi>`) + (l.angle > 0 && isStrong(l.angle) ? " ★ قوي" : "");
  const lines = [];

  if (current > base * (1 + NEAR_PCT)) {
    lines.push(["up", "الاتجاه: صاعد", `السعر ${fmt(current)} فوق ${baseName} ${fmt(base)} — الأفضلية لصفقات الشراء.`]);
  } else if (current < base * (1 - NEAR_PCT)) {
    lines.push(["down", "الاتجاه: هابط", `السعر ${fmt(current)} تحت ${baseName} ${fmt(base)} — الأفضلية لصفقات البيع.`]);
  } else {
    lines.push(["gold", "الاتجاه: محايد", `السعر عند ${baseName} ${fmt(base)} — انتظر الإغلاق فوقه للشراء أو تحته للبيع.`]);
  }

  if (at) {
    lines.push(["gold", "السعر على مستوى", `السعر يلامس ${name(at)} عند ${fmt(at.price)} — انتظر تأكيد الارتداد أو الكسر قبل الدخول.`]);
  }

  const s1 = below[0], s2 = below[1], r1 = above[0], r2 = above[1];
  if (s1) {
    const stop = s2 ? fmt(s2.price) : fmt(s1.price - (r1 ? r1.price - s1.price : s1.price * 0.005) / 2);
    lines.push(["up", "منطقة شراء (دعم)", `شراء عند ${fmt(s1.price)} — ${name(s1)}. الهدف: ${r1 ? fmt(r1.price) : "المستوى التالي"} · وقف الخسارة: ${stop}.`]);
  }
  if (r1) {
    const stop = r2 ? fmt(r2.price) : fmt(r1.price + (s1 ? r1.price - s1.price : r1.price * 0.005) / 2);
    lines.push(["down", "منطقة بيع (مقاومة)", `بيع عند ${fmt(r1.price)} — ${name(r1)}. الهدف: ${s1 ? fmt(s1.price) : "المستوى التالي"} · وقف الخسارة: ${stop}.`]);
  }
  if (r1) {
    lines.push(["up", "اختراق صاعد", `إغلاق فوق ${fmt(r1.price)} يحوّله إلى دعم — شراء نحو ${r2 ? fmt(r2.price) : "المستوى التالي"}.`]);
  }
  if (s1) {
    lines.push(["down", "كسر هابط", `إغلاق تحت ${fmt(s1.price)} يحوّله إلى مقاومة — بيع نحو ${s2 ? fmt(s2.price) : "المستوى التالي"}.`]);
  }

  gannGuideLast = { lines, current, base, baseName };
  return `<h4>الإرشادات</h4>` +
    lines.map(([cls, title, text]) => `<div class="g-line ${cls}"><b>${title}</b><p>${text}</p></div>`).join("") +
    `<p class="g-note">المستويات فوق السعر الحالي مقاومات (بيع)، وتحته دعوم (شراء). ★ = زاوية رئيسية <bdi dir="ltr">(90° · 180° · 270° · 360°)</bdi> أقوى تأثيرًا. إرشادات فنية وليست نصيحة مالية.</p>`;
}

function saveGann() {
  const ids = ["pv-price", "pv-open", "pv-method", "pv-high", "pv-low", "pv-close", "pv-current", "an-price", "an-current", "an-step", "an-cycles"];
  const data = { mode: pivotMode };
  ids.forEach((id) => (data[id] = document.getElementById(id).value));
  localStorage.setItem(GANN_KEY, JSON.stringify(data));
}

function loadGann() {
  try {
    const data = JSON.parse(localStorage.getItem(GANN_KEY)) || {};
    Object.keys(data).forEach((id) => {
      const el = document.getElementById(id);
      if (el && data[id] !== "") el.value = data[id];
    });
    if (data.mode) setPivotMode(data.mode);
  } catch {}
}

let pivotMode = "price";
const CONF_PCT = 0.0015;

const METHODS = {
  woodie: {
    name: "Woodie",
    note: "Woodie: يعطي الإغلاق وزنًا مضاعفًا P = (H+L+2C)/4 لأنه أهم سعر في الجلسة.",
    calc: (o, h, l, c) => {
      const p = (h + l + 2 * c) / 4, r = h - l;
      return { p, levels: [["R2", p + r], ["R1", 2 * p - l], ["S1", 2 * p - h], ["S2", p - r]] };
    },
  },
  demark: {
    name: "DeMark",
    note: "DeMark: يعتمد على علاقة الافتتاح بالإغلاق. X = 2H+L+C إذا أغلق صاعدًا، H+2L+C إذا أغلق هابطًا، H+L+2C إذا تساويا. P = X/4.",
    needsOpen: true,
    calc: (o, h, l, c) => {
      const x = c > o ? 2 * h + l + c : c < o ? h + 2 * l + c : h + l + 2 * c;
      return { p: x / 4, levels: [["R1", x / 2 - l], ["S1", x / 2 - h]] };
    },
  },
  camarilla: {
    name: "Camarilla",
    note: "Camarilla: مستويات حول الإغلاق C ± Range×1.1/12·(1, 2, 3, 6). R3/S3 مناطق ارتداد، وR4/S4 مستويات اختراق.",
    calc: (o, h, l, c) => {
      const r = (h - l) * 1.1, p = (h + l + 2 * c) / 4;
      return { p, levels: [["R4", c + r / 2], ["R3", c + r / 4], ["R2", c + r / 6], ["R1", c + r / 12],
        ["S1", c - r / 12], ["S2", c - r / 6], ["S3", c - r / 4], ["S4", c - r / 2]] };
    },
  },
  fibonacci: {
    name: "Fibonacci",
    note: "Fibonacci: البيفوت الموزون (H+L+2C)/4 ± المدى × 38.2% و61.8% و100%.",
    calc: (o, h, l, c) => {
      const p = (h + l + 2 * c) / 4, r = h - l;
      return { p, levels: [["R3", p + r], ["R2", p + 0.618 * r], ["R1", p + 0.382 * r],
        ["S1", p - 0.382 * r], ["S2", p - 0.618 * r], ["S3", p - r]] };
    },
  },
};

function setPivotMode(mode) {
  if (mode === "hlc") mode = "ohlc";
  pivotMode = mode;
  document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  document.getElementById("pivot-price-row").hidden = mode !== "price";
  document.getElementById("pivot-hlc-row").hidden = mode !== "ohlc";
}

function updateMethodNote() {
  const m = METHODS[document.getElementById("pv-method").value];
  document.getElementById("pv-method-note").textContent = m.note;
}

function currentRowsHtml(levels, current, cols, render) {
  const rows = [];
  let marked = false;
  levels.forEach((l) => {
    if (!marked && l.price !== null && l.price < current * (1 - NEAR_PCT)) {
      rows.push(`<tr class="current-row"><td colspan="${cols}">▶ Current price ${fmt(current)}</td></tr>`);
      marked = true;
    }
    rows.push(render(l));
  });
  if (!marked) rows.push(`<tr class="current-row"><td colspan="${cols}">▶ Current price ${fmt(current)}</td></tr>`);
  return rows.join("");
}

function calcPivot() {
  haptic();
  let pivot, fallback, method = null, methodLevels = [];
  if (pivotMode === "price") {
    pivot = fallback = readNum("pv-price");
  } else {
    const o = readNum("pv-open"), h = readNum("pv-high"), l = readNum("pv-low"), c = readNum("pv-close");
    method = METHODS[document.getElementById("pv-method").value];
    if (!h || !l || !c || h < l || (method.needsOpen && !o)) {
      document.getElementById("pv-method-note").textContent =
        method.needsOpen && !o ? "DeMark يحتاج سعر الافتتاح Open." : "أدخل High و Low و Close (High أكبر من Low).";
      return;
    }
    const res = method.calc(o, h, l, c);
    pivot = res.p;
    methodLevels = res.levels.map(([label, price]) => ({ label, price, title: `${method.name} ${label}`, angle: 0, method: true }));
    fallback = c;
  }
  if (!pivot) return;
  const current = readNum("pv-current") || fallback;
  const root = Math.sqrt(pivot);
  document.getElementById("pv-p").textContent = fmt(pivot);
  document.getElementById("pv-sqrt").textContent = root.toFixed(4);
  document.getElementById("pv-mname").textContent = method ? method.name : "Price";

  const levels = [];
  for (let n = 4; n >= 1; n--) levels.push({ label: `R${n}`, angle: n * 45, price: levelAt(root, n * 45, 1), cls: "res" });
  levels.push({ label: "Pivot", angle: 0, price: pivot, cls: "pivot-row", title: "البيفوت" });
  for (let n = 1; n <= 4; n++) levels.push({ label: `S${n}`, angle: n * 45, price: levelAt(root, n * 45, -1), cls: "sup" });

  const confluent = (price) => price !== null && methodLevels.some((m) => Math.abs(m.price - price) <= price * CONF_PCT);
  levels.forEach((l) => (l.conf = l.angle > 0 && confluent(l.price)));
  methodLevels.forEach((m) => (m.conf = levels.some((l) => l.angle > 0 && l.price !== null && Math.abs(l.price - m.price) <= m.price * CONF_PCT)));
  const confMark = (l) => (l.conf ? `<span class="conf-mark">⊕</span>` : "");

  document.getElementById("pivot-body").innerHTML = currentRowsHtml(levels, current, 4, (l) => {
    const sig = l.price === null ? null : signalOf(l.price, current);
    const valCls = l.cls === "res" ? "up" : l.cls === "sup" ? "down" : "gold";
    return `<tr class="${l.cls}"><td>${l.label}${confMark(l)}</td><td>${l.angle}&deg;</td>${priceCell(l.price, valCls, current)}<td>${sig ? badge(sig, l.angle > 0 && isStrong(l.angle)) : ""}</td></tr>`;
  });

  const wrap = document.getElementById("pivot-method-wrap");
  wrap.hidden = !method;
  if (method) {
    document.getElementById("pivot-method-title").textContent = `${method.name} levels`;
    const sorted = [...methodLevels].sort((a, b) => b.price - a.price);
    document.getElementById("pivot-method-body").innerHTML = currentRowsHtml(sorted, current, 3, (m) => {
      const sig = signalOf(m.price, current);
      return `<tr class="${m.label[0] === "R" ? "res" : "sup"}"><td>${m.label}${confMark(m)}</td>${priceCell(m.price, m.label[0] === "R" ? "up" : "down", current)}<td>${badge(sig, false)}</td></tr>`;
    });
  }

  const guideLevels = [...levels, ...methodLevels].map((l) => (l.conf ? { ...l, title: (l.title || `${l.label} (${l.angle}°)`) + " ⊕ توافق" } : l));
  document.getElementById("pivot-guide").innerHTML = buildGuidance(guideLevels, current, pivot, "البيفوت") +
    (method ? `<p class="g-note">⊕ توافق = مستوى مربع التسعة يقع ضمن 0.15% من مستوى ${method.name} — منطقة أقوى للشراء أو البيع.</p>` : "");
  gannCards.pivot = gannGuideLast;
  document.getElementById("pivot-result").hidden = false;
  addToHistory(`Pivot √ ${method ? method.name + " " : ""}${fmt(pivot)}: R1 ${fmt(levelAt(root, 45, 1))} / S1 ${fmt(levelAt(root, 45, -1))}`, "calc");
  saveGann();
}

function calcAngles() {
  haptic();
  const price = readNum("an-price");
  if (!price) return;
  const current = readNum("an-current") || price;
  const step = parseFloat(document.getElementById("an-step").value);
  const cycles = parseInt(document.getElementById("an-cycles").value, 10);
  const root = Math.sqrt(price);
  document.getElementById("an-sqrt").textContent = root.toFixed(4);
  document.getElementById("an-deg").textContent = priceAngle(price).toFixed(1) + "°";

  const rows = [];
  const levels = [];
  const max = 360 * cycles;
  for (let a = step; a <= max + 1e-9; a += step) {
    const cls = a % 360 === 0 ? "cycle" : a % 90 === 0 ? "cardinal" : "";
    const label = Number.isInteger(a) ? a : +a.toFixed(1);
    const up = levelAt(root, a, 1), down = levelAt(root, a, -1);
    levels.push({ label: `+${label}°`, angle: label, price: up }, { label: `−${label}°`, angle: label, price: down });
    rows.push(`<tr class="${cls}"><td>${label}&deg;${isStrong(a) ? " ★" : ""}</td>${priceCell(up, "up", current, a)}${priceCell(down, "down", current, a)}</tr>`);
  }
  document.getElementById("angles-body").innerHTML = rows.join("");
  document.getElementById("angles-guide").innerHTML = buildGuidance(
    levels.map((l) => ({ ...l, title: "زاوية " + l.label })), current, price, "السعر الأساسي"
  );
  gannCards.angles = gannGuideLast;
  document.getElementById("angles-result").hidden = false;
  addToHistory(`Angles ${fmt(price)}: 90° ↑ ${fmt(levelAt(root, 90, 1))} ↓ ${fmt(levelAt(root, 90, -1))}`, "calc");
  saveGann();
}

function useDisplay(id) {
  haptic();
  const v = document.getElementById("display").value;
  if (/^\d+(\.\d+)?$/.test(v)) document.getElementById(id).value = v;
}

function showTab(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === "tab-" + name));
  const t = document.querySelector(`.tab[data-tab="${name}"]`);
  if (t) t.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  if (name === "macro" && typeof macroLast !== "undefined" && !macroLast && !document.getElementById("macro-run").disabled) runMacro(true);
  if (name === "settings" && typeof renderSettings === "function") renderSettings();
  if (name === "risk" && typeof renderAlerts === "function") renderAlerts();
}

window.gsBack = () => {
  const cur = document.querySelector(".tab.active");
  if (cur && cur.dataset.tab !== "calc") { showTab("calc"); return true; }
  return false;
};

function sendToCalculator(value) {
  haptic();
  document.getElementById("display").value = Math.round(value);
  showTab("calc");
  pulseDisplay("flash-gold");
}

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => { haptic(); showTab(t.dataset.tab); }));
  document.querySelectorAll(".seg-btn").forEach((b) => b.addEventListener("click", () => { haptic(); setPivotMode(b.dataset.mode); }));
  document.querySelectorAll(".levels").forEach((tbl) =>
    tbl.addEventListener("click", (e) => {
      const cell = e.target.closest("td.price");
      if (cell) sendToCalculator(parseFloat(cell.dataset.v));
    })
  );
  document.getElementById("pv-method").addEventListener("change", () => { updateMethodNote(); saveGann(); });
  loadGann();
  updateMethodNote();
});
