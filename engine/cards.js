/* Telegram image cards (design "C": 3D price ladder). Drawn on canvas, sent with sendPhoto; text stays as caption/reply. */
const CARD_W = 1080, CARD_H = 1350;
const CARD_COL = { up: ["#7dffc2", "#159a5c"], down: ["#ff8a93", "#b81c2c"], gold: ["#fff2b8", "#d19b2d"], blue: ["#6fd8ff", "#1477b8"], gray: ["#c9c9c9", "#5a5a5a"] };
const AR_FONT = "'Noto Naskh Arabic','Noto Sans Arabic','Cairo','Roboto',sans-serif";
let cardLogo = null;

/* Trade type from the timeframe. */
function tfType(tf) {
  if (["1m", "5m", "15m"].includes(tf)) return { k: "scalp", ar: "سكالبينج", en: "SCALP", hold: "دقائق إلى ساعة" };
  if (["30m", "1h"].includes(tf)) return { k: "day", ar: "داي تريد", en: "INTRADAY", hold: "ساعات · خلال اليوم" };
  return { k: "swing", ar: "سوينج", en: "SWING", hold: "أيام إلى أسابيع" };
}

function cardLoadLogo() {
  if (cardLogo) return Promise.resolve(cardLogo);
  return new Promise((ok) => { const i = new Image(); i.onload = () => ok((cardLogo = i)); i.onerror = () => ok(null); i.src = "logo.png"; });
}
function cardRound(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
const cardClean = (s) => String(s).replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim().replace(/[\u2066\u2069]/g, "").replace(/[-+−]?[A-Za-z0-9][A-Za-z0-9 ,.:%+\-−\/·&=]*[A-Za-z0-9%]|[-+−]?\d/g, "\u2066$&\u2069");
function cardText(g, s, x, y, font, color, align = "right", dir = "rtl") { g.font = font; g.fillStyle = color; g.textAlign = align; g.direction = dir; g.fillText(cardClean(s), x, y); }
function cardFit(g, s, maxW, font) {
  g.font = font; s = cardClean(s);
  if (g.measureText(s).width <= maxW) return s;
  while (s.length > 1 && g.measureText(s + "…").width > maxW) s = s.slice(0, -1);
  return s + "…";
}
function cardWrap(g, s, maxW, font) {
  g.font = font; g.direction = "rtl";
  const words = cardClean(s).split(/\s+/), lines = []; let cur = "";
  words.forEach((w) => { const t = cur ? cur + " " + w : w; if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
  if (cur) lines.push(cur);
  return lines;
}
/* 3D platform: top face + darker front face + drop shadow. */
function cardSlab(g, x, y, w, h, col, depth = 22) {
  g.save();
  g.shadowColor = "rgba(0,0,0,0.65)"; g.shadowBlur = 40; g.shadowOffsetY = 30;
  g.fillStyle = col[1]; cardRound(g, x, y + depth, w, h, 24); g.fill();
  g.restore();
  g.fillStyle = "rgba(0,0,0,0.35)"; cardRound(g, x, y + depth, w, h, 24); g.fill();
  const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, col[0]); gr.addColorStop(1, col[1]);
  g.fillStyle = gr; cardRound(g, x, y, w, h, 24); g.fill();
  g.strokeStyle = "rgba(255,255,255,0.45)"; g.lineWidth = 2; g.beginPath(); g.moveTo(x + 24, y + 2); g.lineTo(x + w - 24, y + 2); g.stroke();
}
function cardPill(g, s, x, y, col, font = `900 38px ${AR_FONT}`, alignLeft = true) {
  g.font = font; g.direction = "rtl";
  const w = g.measureText(s).width + 56, h = 66, px = alignLeft ? x : x - w;
  g.fillStyle = col[1]; cardRound(g, px, y + 9, w, h, 33); g.fill();
  const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, col[0]); gr.addColorStop(1, col[1]);
  g.fillStyle = gr; cardRound(g, px, y, w, h, 33); g.fill();
  cardText(g, s, px + w / 2, y + 46, font, "#0a1a12", "center");
  return w;
}

/* spec: { tab, sym, name, tf, dir, head, sub, ladder:[{k,label,v,rr}], rows:[{c,t,d}], chips:[], guide, foot, fmt } */
async function drawCard(spec) {
  const cv = document.createElement("canvas"); cv.width = CARD_W; cv.height = CARD_H;
  const g = cv.getContext("2d"), f = spec.fmt || ((x) => fmtP(x));
  const bg = g.createRadialGradient(540, 1500, 50, 540, 900, 1100); bg.addColorStop(0, "#3d2a06"); bg.addColorStop(0.55, "#0d0a05"); bg.addColorStop(1, "#000");
  g.fillStyle = bg; g.fillRect(0, 0, CARD_W, CARD_H);
  // perspective floor grid
  g.save(); g.strokeStyle = "rgba(247,215,116,0.13)"; g.lineWidth = 2;
  const hz = 640, vx = 540;
  for (let i = -12; i <= 12; i++) { g.beginPath(); g.moveTo(vx + i * 18, hz); g.lineTo(vx + i * 160, CARD_H); g.stroke(); }
  for (let k = 0; k < 12; k++) { const y = hz + Math.pow(k / 11, 1.8) * (CARD_H - hz); g.beginPath(); g.moveTo(0, y); g.lineTo(CARD_W, y); g.stroke(); }
  g.restore();
  // header
  const logo = await cardLoadLogo();
  if (logo) { g.save(); g.shadowColor = "rgba(247,215,116,0.55)"; g.shadowBlur = 24; g.drawImage(logo, CARD_W - 60 - 130, 44, 130, 130); g.restore(); }
  const gold = g.createLinearGradient(0, 60, 0, 160); gold.addColorStop(0, "#fff6c9"); gold.addColorStop(0.35, "#f7d774"); gold.addColorStop(0.7, "#c8922b"); gold.addColorStop(1, "#f1c95b");
  g.save(); g.shadowColor = "rgba(0,0,0,0.6)"; g.shadowOffsetY = 6; g.shadowBlur = 10;
  cardText(g, spec.sym || "XAUUSD", CARD_W - 215, 140, `900 92px 'Orbitron',${AR_FONT}`, gold, "right", "ltr"); g.restore();
  cardText(g, cardFit(g, [spec.name, spec.tf ? tfLabel(spec.tf) : "", spec.tab].filter(Boolean).join(" · "), 520, `600 34px ${AR_FONT}`), CARD_W - 215, 192, `600 34px ${AR_FONT}`, "rgba(247,215,116,0.8)");
  const dcol = spec.dir > 0 ? CARD_COL.up : spec.dir < 0 ? CARD_COL.down : CARD_COL.gold;
  const w1 = cardPill(g, spec.dir > 0 ? "▲ BUY شراء" : spec.dir < 0 ? "▼ SELL بيع" : spec.badge || "● INFO", 60, 56, dcol);
  if (spec.tf) { const tt = tfType(spec.tf); cardPill(g, `${tt.ar} · ${tt.en}`, 60, 140, CARD_COL.gold, `800 30px ${AR_FONT}`); }
  // title
  let y = 270;
  cardText(g, cardFit(g, spec.head || "", CARD_W - 120, `900 46px ${AR_FONT}`), CARD_W - 60, y, `900 46px ${AR_FONT}`, "#ffffff");
  if (spec.sub) { y += 52; cardWrap(g, spec.sub, CARD_W - 120, `600 32px ${AR_FONT}`).slice(0, 2).forEach((l, i) => cardText(g, l, CARD_W - 60, y + i * 42, `600 32px ${AR_FONT}`, "rgba(255,255,255,0.75)")); y += spec.sub.length > 60 ? 42 : 0; }
  y += 40;
  const bottom = CARD_H - 230;
  if (spec.ladder && spec.ladder.length) {
    const L = [...spec.ladder].sort((a, b) => b.v - a.v), n = L.length;
    const gap = (bottom - y) / n, h = Math.min(118, gap - 34);
    // direction rail
    const rail = g.createLinearGradient(0, y, 0, bottom); rail.addColorStop(0, spec.dir >= 0 ? "#6fd8ff" : "#ff8a93"); rail.addColorStop(1, spec.dir >= 0 ? "#f7d774" : "#6fd8ff");
    g.save(); g.shadowColor = spec.dir >= 0 ? "#5dffb4" : "#ff6b77"; g.shadowBlur = 30; g.fillStyle = rail; cardRound(g, 40, y + 20, 14, bottom - y - 60, 7); g.fill(); g.restore();
    L.forEach((s, i) => {
      const col = CARD_COL[{ tp2: "blue", tp1: "up", en: "gold", sl: "down", lv: "gray", inv: "down" }[s.k] || "gold"];
      const big = s.k === "en", x = big ? 80 : 110, w = CARD_W - x - (big ? 60 : 90), yy = y + i * gap;
      cardSlab(g, x, yy, w, big ? h + 14 : h, col);
      const ink = s.k === "en" ? "#2a1a02" : "#ffffff", mid = yy + (big ? h + 14 : h) / 2 + 15;
      cardText(g, s.label, x + w - 36, mid, `800 38px ${AR_FONT}`, ink);
      cardText(g, f(s.v), x + 36, mid + 3, `800 52px 'Orbitron',Roboto,sans-serif`, ink, "left", "ltr");
      if (s.rr) { g.font = `800 30px Roboto,sans-serif`; const tw = g.measureText(s.rr).width + 28; g.fillStyle = "rgba(0,0,0,0.6)"; cardRound(g, x + w - tw - 20, yy - 30, tw, 46, 12); g.fill(); cardText(g, s.rr, x + w - 20 - tw / 2, yy + 3, `800 30px Roboto,sans-serif`, "#fff", "center", "ltr"); }
    });
  } else if (spec.rows && spec.rows.length) {
    const rows = spec.rows.slice(0, 6), avail = bottom - y, font = `600 30px ${AR_FONT}`;
    const items = rows.map((r) => ({ ...r, lines: cardWrap(g, r.d || "", CARD_W - 220, font).slice(0, 3) }));
    const need = items.reduce((s, r) => s + 70 + r.lines.length * 40, 0) + (items.length - 1) * 30, sc = Math.min(1, avail / need);
    items.forEach((r) => {
      const h = (70 + r.lines.length * 40) * sc, col = CARD_COL[r.c] || CARD_COL.gold;
      g.save(); g.shadowColor = "rgba(0,0,0,0.6)"; g.shadowBlur = 30; g.shadowOffsetY = 18;
      g.fillStyle = "rgba(20,18,12,0.92)"; cardRound(g, 60, y, CARD_W - 120, h, 24); g.fill(); g.restore();
      g.fillStyle = "rgba(255,255,255,0.06)"; cardRound(g, 60, y, CARD_W - 120, h, 24); g.fill();
      const bar = g.createLinearGradient(0, y, 0, y + h); bar.addColorStop(0, col[0]); bar.addColorStop(1, col[1]);
      g.fillStyle = bar; cardRound(g, CARD_W - 60 - 16, y, 16, h, 8); g.fill();
      cardText(g, r.t, CARD_W - 100, y + 48 * sc, `800 ${Math.round(36 * sc)}px ${AR_FONT}`, col[0]);
      r.lines.forEach((l, k) => cardText(g, l, CARD_W - 100, y + (90 + k * 40) * sc, `600 ${Math.round(30 * sc)}px ${AR_FONT}`, "rgba(255,255,255,0.85)"));
      y += h + 30 * sc;
    });
  }
  // chips + guide + footer
  let cy = CARD_H - 200;
  if (spec.chips && spec.chips.length) {
    let cx = CARD_W - 60; g.font = `700 28px ${AR_FONT}`;
    spec.chips.slice(0, 4).forEach((c) => {
      const w = g.measureText(c).width + 36; if (cx - w < 60) return;
      g.fillStyle = "rgba(247,215,116,0.12)"; cardRound(g, cx - w, cy - 36, w, 52, 26); g.fill();
      g.strokeStyle = "rgba(247,215,116,0.45)"; g.lineWidth = 2; cardRound(g, cx - w, cy - 36, w, 52, 26); g.stroke();
      cardText(g, c, cx - w / 2, cy, `700 28px ${AR_FONT}`, "#f7d774", "center"); cx -= w + 14;
    });
  }
  if (spec.guide) cardWrap(g, spec.guide, CARD_W - 120, `700 30px ${AR_FONT}`).slice(0, 2).forEach((l, i) => cardText(g, l, CARD_W - 60, CARD_H - 120 + i * 38, `700 30px ${AR_FONT}`, "#ffffff"));
  cardText(g, cardFit(g, `Gold Strategy · ${spec.foot || ""} · ليست نصيحة مالية`, CARD_W - 330, `500 24px ${AR_FONT}`), CARD_W - 60, CARD_H - 36, `500 24px ${AR_FONT}`, "rgba(255,255,255,0.45)");
  cardText(g, fmtTime(new Date(), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }), 60, CARD_H - 36, `500 24px Roboto,sans-serif`, "rgba(255,255,255,0.45)", "left", "ltr");
  return new Promise((ok, no) => { try { cv.toBlob((b) => (b ? ok(b) : no(new Error("canvas"))), "image/png"); } catch (e) { no(e); } });
}
