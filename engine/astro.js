/* Financial astrology engine for XAUUSD: geocentric tropical planet positions (Schlyter orbital
   elements with perturbations, ~1-2′ accuracy), Gann planetary price lines, Square of 9 planet
   levels, aspect/station/lunation reversal dates, historical hit-rate test and a 3D zodiac wheel. */
const RAD = Math.PI / 180;
const norm360 = (x) => ((x % 360) + 360) % 360;
const wrap180 = (x) => { const v = norm360(x); return v > 180 ? v - 360 : v; };
const VS = "\uFE0E";
const BODIES = [
  { id: "sun", ar: "الشمس", g: "☉", w: 3, r: 0.30, c: "#ffd34d" },
  { id: "moon", ar: "القمر", g: "☽", w: 1, r: 0.22, c: "#e8ecf5" },
  { id: "mercury", ar: "عطارد", g: "☿", w: 1, r: 0.37, c: "#c9b8a0" },
  { id: "venus", ar: "الزهرة", g: "♀", w: 2, r: 0.44, c: "#ffe2b8" },
  { id: "mars", ar: "المريخ", g: "♂", w: 2, r: 0.51, c: "#ff6a4d" },
  { id: "jupiter", ar: "المشتري", g: "♃", w: 3, r: 0.58, c: "#f0b46a" },
  { id: "saturn", ar: "زحل", g: "♄", w: 3, r: 0.65, c: "#e8d08a" },
  { id: "uranus", ar: "أورانوس", g: "♅", w: 2, r: 0.71, c: "#8fe6f0" },
  { id: "neptune", ar: "نبتون", g: "♆", w: 1, r: 0.76, c: "#6f8dff" },
  { id: "node", ar: "عقدة الشمال", g: "☊", w: 1, r: 0.16, c: "#c69cff" },
];
const BODY = Object.fromEntries(BODIES.map((b) => [b.id, b]));
const SIGNS_AR = ["الحمل", "الثور", "الجوزاء", "السرطان", "الأسد", "العذراء", "الميزان", "العقرب", "القوس", "الجدي", "الدلو", "الحوت"];
const SIGN_G = ["♈", "♉", "♊", "♋", "♌", "♍", "♎", "♏", "♐", "♑", "♒", "♓"];
const ELEMENT_C = ["#ff7a59", "#6fdc8c", "#ffe27a", "#6fb8ff"];
const ASPECTS = [
  { a: 0, ar: "اقتران", g: "☌", w: 1, c: "#f7d774" },
  { a: 60, ar: "تسديس", g: "⚹", w: 0.7, c: "#19e28a" },
  { a: 90, ar: "تربيع", g: "□", w: 1, c: "#ff4d5a" },
  { a: 120, ar: "تثليث", g: "△", w: 0.7, c: "#19e28a" },
  { a: 180, ar: "تقابل", g: "☍", w: 1, c: "#ff4d5a" },
];
const ASTRO_KEY = "gs_astro";
let astroLast = null;

const dayNum = (date) => date.getTime() / 86400000 + 2440587.5 - 2451543.5;
const dateOf = (d) => new Date((d - 2440587.5 + 2451543.5) * 86400000);

const ELEMENTS = {
  sun: (d) => ({ N: 0, i: 0, w: 282.9404 + 4.70935e-5 * d, a: 1, e: 0.016709 - 1.151e-9 * d, M: 356.047 + 0.9856002585 * d }),
  moon: (d) => ({ N: 125.1228 - 0.0529538083 * d, i: 5.1454, w: 318.0634 + 0.1643573223 * d, a: 60.2666, e: 0.0549, M: 115.3654 + 13.0649929509 * d }),
  mercury: (d) => ({ N: 48.3313 + 3.24587e-5 * d, i: 7.0047 + 5e-8 * d, w: 29.1241 + 1.01444e-5 * d, a: 0.387098, e: 0.205635 + 5.59e-10 * d, M: 168.6562 + 4.0923344368 * d }),
  venus: (d) => ({ N: 76.6799 + 2.4659e-5 * d, i: 3.3946 + 2.75e-8 * d, w: 54.891 + 1.38374e-5 * d, a: 0.72333, e: 0.006773 - 1.302e-9 * d, M: 48.0052 + 1.6021302244 * d }),
  mars: (d) => ({ N: 49.5574 + 2.11081e-5 * d, i: 1.8497 - 1.78e-8 * d, w: 286.5016 + 2.92961e-5 * d, a: 1.523688, e: 0.093405 + 2.516e-9 * d, M: 18.6021 + 0.5240207766 * d }),
  jupiter: (d) => ({ N: 100.4542 + 2.76854e-5 * d, i: 1.303 - 1.557e-7 * d, w: 273.8777 + 1.64505e-5 * d, a: 5.20256, e: 0.048498 + 4.469e-9 * d, M: 19.895 + 0.0830853001 * d }),
  saturn: (d) => ({ N: 113.6634 + 2.3898e-5 * d, i: 2.4886 - 1.081e-7 * d, w: 339.3939 + 2.97661e-5 * d, a: 9.55475, e: 0.055546 - 9.499e-9 * d, M: 316.967 + 0.0334442282 * d }),
  uranus: (d) => ({ N: 74.0005 + 1.3978e-5 * d, i: 0.7733 + 1.9e-8 * d, w: 96.6612 + 3.0565e-5 * d, a: 19.18171 - 1.55e-8 * d, e: 0.047318 + 7.45e-9 * d, M: 142.5905 + 0.011725806 * d }),
  neptune: (d) => ({ N: 131.7806 + 3.0173e-5 * d, i: 1.77 - 2.55e-7 * d, w: 272.8461 - 6.027e-6 * d, a: 30.05826 + 3.313e-8 * d, e: 0.008606 + 2.15e-9 * d, M: 260.2471 + 0.005995147 * d }),
};

function orbit(el) {
  const M = norm360(el.M) * RAD;
  let E = M + el.e * Math.sin(M) * (1 + el.e * Math.cos(M));
  for (let k = 0; k < 8; k++) E = E - (E - el.e * Math.sin(E) - M) / (1 - el.e * Math.cos(E));
  const xv = el.a * (Math.cos(E) - el.e), yv = el.a * Math.sqrt(1 - el.e * el.e) * Math.sin(E);
  const v = Math.atan2(yv, xv), r = Math.hypot(xv, yv);
  const N = el.N * RAD, i = el.i * RAD, vw = v + el.w * RAD;
  return {
    v, r,
    x: r * (Math.cos(N) * Math.cos(vw) - Math.sin(N) * Math.sin(vw) * Math.cos(i)),
    y: r * (Math.sin(N) * Math.cos(vw) + Math.cos(N) * Math.sin(vw) * Math.cos(i)),
    z: r * Math.sin(vw) * Math.sin(i),
  };
}

function planetLon(id, d) {
  const se = ELEMENTS.sun(d), so = orbit(se);
  const sunLon = norm360(so.v / RAD + se.w);
  if (id === "sun") return sunLon;
  if (id === "node") return norm360(125.1228 - 0.0529538083 * d);
  if (id === "moon") {
    const el = ELEMENTS.moon(d), o = orbit(el);
    let lon = Math.atan2(o.y, o.x) / RAD;
    const Ms = norm360(se.M) * RAD, Mm = norm360(el.M) * RAD;
    const Ls = se.M + se.w, Lm = el.M + el.w + el.N;
    const D = (Lm - Ls) * RAD, F = (Lm - el.N) * RAD;
    lon += -1.274 * Math.sin(Mm - 2 * D) + 0.658 * Math.sin(2 * D) - 0.186 * Math.sin(Ms) - 0.059 * Math.sin(2 * Mm - 2 * D)
      - 0.057 * Math.sin(Mm - 2 * D + Ms) + 0.053 * Math.sin(Mm + 2 * D) + 0.046 * Math.sin(2 * D - Ms) + 0.041 * Math.sin(Mm - Ms)
      - 0.035 * Math.sin(D) - 0.031 * Math.sin(Mm + Ms) - 0.015 * Math.sin(2 * F - 2 * D) + 0.011 * Math.sin(Mm - 4 * D);
    return norm360(lon);
  }
  const o = orbit(ELEMENTS[id](d));
  let lon = Math.atan2(o.y, o.x) / RAD;
  const lat = Math.atan2(o.z, Math.hypot(o.x, o.y));
  const Mj = norm360(ELEMENTS.jupiter(d).M) * RAD, Ms = norm360(ELEMENTS.saturn(d).M) * RAD, Mu = norm360(ELEMENTS.uranus(d).M) * RAD;
  const s = (x) => Math.sin(x), c = (x) => Math.cos(x);
  if (id === "jupiter") lon += -0.332 * s(2 * Mj - 5 * Ms - 67.6 * RAD) - 0.056 * s(2 * Mj - 2 * Ms + 21 * RAD) + 0.042 * s(3 * Mj - 5 * Ms + 21 * RAD)
    - 0.036 * s(Mj - 2 * Ms) + 0.022 * c(Mj - Ms) + 0.023 * s(2 * Mj - 3 * Ms + 52 * RAD) - 0.016 * s(Mj - 5 * Ms - 69 * RAD);
  if (id === "saturn") lon += 0.812 * s(2 * Mj - 5 * Ms - 67.6 * RAD) - 0.229 * c(2 * Mj - 4 * Ms - 2 * RAD) + 0.119 * s(Mj - 2 * Ms - 3 * RAD)
    + 0.046 * s(2 * Mj - 6 * Ms - 69 * RAD) + 0.014 * s(Mj - 3 * Ms + 32 * RAD);
  if (id === "uranus") lon += 0.04 * s(Ms - 2 * Mu + 6 * RAD) + 0.035 * s(Ms - 3 * Mu + 33 * RAD) - 0.015 * s(Mj - Mu + 20 * RAD);
  const rr = o.r * Math.cos(lat);
  const xg = rr * Math.cos(lon * RAD) + so.r * Math.cos(sunLon * RAD);
  const yg = rr * Math.sin(lon * RAD) + so.r * Math.sin(sunLon * RAD);
  return norm360(Math.atan2(yg, xg) / RAD);
}

const speedOf = (id, d) => wrap180(planetLon(id, d + 0.5) - planetLon(id, d - 0.5));
const signText = (lon) => `${Math.floor(lon % 30)}°${String(Math.floor((lon % 1) * 60)).padStart(2, "0")}′ ${SIGNS_AR[Math.floor(lon / 30)]}`;

function bisect(f, a, b) {
  let fa = f(a);
  for (let k = 0; k < 30; k++) {
    const m = (a + b) / 2, fm = f(m);
    if ((fa < 0) === (fm < 0)) { a = m; fa = fm; } else b = m;
  }
  return (a + b) / 2;
}

const ASPECT_BODIES = ["sun", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"];

function scanEvents(d0, d1) {
  const ev = [];
  const days = [];
  for (let d = Math.floor(d0); d <= Math.ceil(d1); d++) days.push(d);
  const pos = days.map((d) => Object.fromEntries(ASPECT_BODIES.map((id) => [id, planetLon(id, d)])));
  for (let x = 0; x < ASPECT_BODIES.length; x++) for (let y = x + 1; y < ASPECT_BODIES.length; y++) {
    const A = ASPECT_BODIES[x], B = ASPECT_BODIES[y];
    ASPECTS.forEach((asp) => {
      (asp.a === 0 || asp.a === 180 ? [asp.a] : [asp.a, -asp.a]).forEach((target) => {
        for (let k = 1; k < days.length; k++) {
          const h0 = wrap180(pos[k - 1][A] - pos[k - 1][B] - target), h1 = wrap180(pos[k][A] - pos[k][B] - target);
          if ((h0 < 0) !== (h1 < 0) && Math.abs(h0 - h1) < 30) {
            const t = bisect((d) => wrap180(planetLon(A, d) - planetLon(B, d) - target), days[k - 1], days[k]);
            if (t < d0 || t > d1) continue;
            const strength = Math.min(3, Math.max(1, Math.round(((BODY[A].w + BODY[B].w) / 2) * asp.w)));
            ev.push({ d: t, kind: "aspect", A, B, asp, strength, text: `${BODY[A].ar} ${asp.ar} ${BODY[B].ar}`, g: `${BODY[A].g}${VS}${asp.g}${VS}${BODY[B].g}${VS}` });
          }
        }
      });
    });
  }
  ["mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"].forEach((id) => {
    let prev = speedOf(id, days[0]);
    for (let k = 1; k < days.length; k++) {
      const sp = speedOf(id, days[k]);
      if ((prev < 0) !== (sp < 0)) {
        const t = bisect((d) => speedOf(id, d), days[k - 1], days[k]);
        if (t >= d0 && t <= d1) {
          const retro = prev > 0;
          ev.push({ d: t, kind: "station", A: id, strength: ["jupiter", "saturn", "mercury", "mars"].includes(id) ? (id === "mercury" ? 2 : 3) : 2,
            text: `${BODY[id].ar} ${retro ? "يبدأ التراجع (Retrograde)" : "يعود مستقيمًا (Direct)"}`, g: `${BODY[id].g}${VS} ${retro ? "℞" : "D"}` });
        }
      }
      prev = sp;
    }
  });
  const sm = (d) => wrap180(planetLon("moon", d) - planetLon("sun", d));
  for (let d = d0; d < d1; d += 0.25) {
    const a = sm(d), b = sm(d + 0.25);
    if ((a < 0) !== (b < 0) && Math.abs(a - b) < 90) ev.push({ d: bisect(sm, d, d + 0.25), kind: "moon", strength: 1, text: "قمر جديد (محاق)", g: "●" });
    const fa = wrap180(a - 180), fb = wrap180(b - 180);
    if ((fa < 0) !== (fb < 0) && Math.abs(fa - fb) < 90) ev.push({ d: bisect((x) => wrap180(sm(x) - 180), d, d + 0.25), kind: "moon", strength: 1, text: "بدر كامل", g: "○" });
  }
  for (let k = 1; k < days.length; k++) {
    const s0 = Math.floor(pos[k - 1].sun / 30), s1 = Math.floor(pos[k].sun / 30);
    if (s0 !== s1) {
      const target = s1 * 30;
      const t = bisect((d) => wrap180(planetLon("sun", d) - target), days[k - 1], days[k]);
      if (t >= d0 && t <= d1) ev.push({ d: t, kind: "ingress", strength: s1 % 3 === 0 ? 3 : 1, text: `دخول الشمس برج ${SIGNS_AR[s1]}${s1 % 3 === 0 ? " (نقطة كاردينال)" : ""}`, g: `☉${VS}→${SIGN_G[s1]}${VS}` });
    }
  }
  return ev.sort((a, b) => a.d - b.d);
}

function historicalTest(bars) {
  const closed = bars.filter((b) => !b.live);
  if (closed.length < 120) return null;
  const atr = atrSeries(closed);
  const piv = zigzag(closed, atr, 2).filter((p) => !p.prov).map((p) => p.i);
  const near = new Set();
  piv.forEach((i) => { for (let k = -2; k <= 2; k++) near.add(i + k); });
  const base = closed.filter((_, i) => near.has(i)).length / closed.length;
  const d0 = dayNum(closed[20].t), d1 = dayNum(closed[closed.length - 3].t);
  const events = scanEvents(d0, d1).filter((e) => e.strength >= 2);
  let hits = 0;
  const idxOf = (d) => { const t = dateOf(d).getTime(); let i = closed.findIndex((b) => b.t.getTime() >= t - 43200000); return i < 0 ? closed.length - 1 : i; };
  events.forEach((e) => { if (near.has(idxOf(e.d))) hits++; });
  return { n: events.length, hits, rate: events.length ? hits / events.length : 0, base, pivots: piv.length, days: closed.length };
}

function astroLevels(positions, price) {
  const lv = [];
  const lo = price * 0.95, hi = price * 1.05;
  positions.forEach((p) => {
    const b = BODY[p.id];
    const angles = p.id === "sun" ? [[0, "☌"], [90, "□"], [180, "☍"], [270, "□"]] : [[0, "☌"], [180, "☍"]];
    angles.forEach(([off, ag]) => {
      const ang = norm360(p.lon + off);
      for (let k = Math.floor(lo / 360) - 1; k <= Math.ceil(hi / 360); k++) {
        const v = ang + 360 * k;
        if (v >= lo && v <= hi) lv.push({ p: v, id: p.id, method: "Gann", ag, w: b.w });
      }
      for (let k = Math.floor((Math.sqrt(lo) * 180 - 225 - ang) / 360); k <= Math.ceil((Math.sqrt(hi) * 180 - 225 - ang) / 360); k++) {
        const v = Math.pow((ang + 225 + 360 * k) / 180, 2);
        if (v >= lo && v <= hi) lv.push({ p: v, id: p.id, method: "Sq9", ag, w: b.w });
      }
    });
  });
  lv.sort((a, b) => a.p - b.p);
  lv.forEach((l) => {
    const mates = lv.filter((m) => m !== l && Math.abs(m.p - l.p) <= price * 0.0015 && m.id !== l.id);
    l.cluster = mates.length;
    l.score = l.w + mates.reduce((s, m) => s + m.w, 0) + (l.id === "moon" ? -1 : 0);
  });
  return lv;
}

function analyzeAstro(price, dayBars) {
  const now = new Date(), d = dayNum(now);
  const positions = BODIES.map((b) => ({ id: b.id, lon: planetLon(b.id, d), speed: b.id === "node" ? -0.053 : speedOf(b.id, d) }));
  const aspectsNow = [];
  const pb = positions.filter((p) => p.id !== "node");
  for (let x = 0; x < pb.length; x++) for (let y = x + 1; y < pb.length; y++) {
    const sep = Math.abs(wrap180(pb[x].lon - pb[y].lon));
    ASPECTS.forEach((asp) => { const orb = Math.abs(sep - asp.a); if (orb <= (pb[x].id === "moon" || pb[y].id === "moon" ? 4 : 6)) aspectsNow.push({ A: pb[x].id, B: pb[y].id, asp, orb }); });
  }
  const moonSep = norm360(positions[1].lon - positions[0].lon);
  const illum = (1 - Math.cos(moonSep * RAD)) / 2;
  const phase = moonSep < 22.5 || moonSep >= 337.5 ? "محاق" : moonSep < 67.5 ? "هلال متزايد" : moonSep < 112.5 ? "تربيع أول" : moonSep < 157.5 ? "أحدب متزايد"
    : moonSep < 202.5 ? "بدر" : moonSep < 247.5 ? "أحدب متناقص" : moonSep < 292.5 ? "تربيع أخير" : "هلال متناقص";
  const upcoming = scanEvents(d, d + 45);
  const levels = astroLevels(positions, price);
  const test = dayBars ? historicalTest(dayBars) : null;
  return { now, price, positions, aspectsNow, moonSep, illum, phase, upcoming, levels, test, xauAngle: priceAngle(price) };
}

/* ---------- 3D zodiac wheel ---------- */
let wheelRot = 0, wheelRAF = null, wheelDrag = null;
const ELEV = 0.52;

function drawWheel() {
  const cv = document.getElementById("astro-wheel");
  if (!cv || !astroLast) return;
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth, H = 330;
  if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const cx = W / 2, cy = H / 2 + 12, R = Math.min(W * 0.47, 175), F = 700;
  const P = (lon, rad, h = 0) => {
    const a = (180 - lon) * RAD + wheelRot;
    const x0 = rad * Math.cos(a), z0 = rad * Math.sin(a);
    const yp = h * Math.cos(ELEV) - z0 * Math.sin(ELEV), zp = z0 * Math.cos(ELEV) + h * Math.sin(ELEV);
    const s = F / (F + zp);
    return { x: cx + x0 * s, y: cy - yp * s, s, z: zp };
  };
  const bg = g.createRadialGradient(cx, cy, 10, cx, cy, R * 1.3);
  bg.addColorStop(0, "rgba(224,168,46,0.18)"); bg.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = bg; g.fillRect(0, 0, W, H);

  const ring = (rad, h) => { const pts = []; for (let k = 0; k <= 120; k++) pts.push(P(k * 3, rad, h)); return pts; };
  const path = (pts) => { g.beginPath(); pts.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); };
  g.save(); g.filter = "blur(10px)"; g.fillStyle = "rgba(0,0,0,0.75)"; path(ring(R * 1.02, -26)); g.fill(); g.restore();
  const outerTop = ring(R, 0), outerBot = ring(R, -12);
  const wall = g.createLinearGradient(0, cy, 0, cy + R * Math.sin(ELEV) + 14);
  wall.addColorStop(0, "#8a5a12"); wall.addColorStop(0.5, "#f2c14e"); wall.addColorStop(1, "#4a2e05");
  g.fillStyle = wall; g.beginPath();
  outerTop.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  outerBot.slice().reverse().forEach((p) => g.lineTo(p.x, p.y)); g.closePath(); g.fill();
  const band = g.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  band.addColorStop(0, "#fff1b8"); band.addColorStop(0.35, "#d79a2b"); band.addColorStop(0.65, "#f7d774"); band.addColorStop(1, "#8a5a12");
  g.fillStyle = band; path(outerTop); ring(R * 0.8, 0).slice().reverse().forEach((p) => g.lineTo(p.x, p.y)); g.closePath(); g.fill();
  const disc = g.createRadialGradient(cx, cy, 5, cx, cy, R * 0.8);
  disc.addColorStop(0, "#1b1407"); disc.addColorStop(1, "#070604");
  g.fillStyle = disc; path(ring(R * 0.8, 0)); g.fill();
  g.strokeStyle = "rgba(255,243,196,0.9)"; g.lineWidth = 1.2; path(outerTop); g.stroke(); path(ring(R * 0.8, 0)); g.stroke(); g.lineWidth = 1;

  for (let s = 0; s < 12; s++) {
    const a = P(s * 30, R * 0.8), b = P(s * 30, R);
    g.strokeStyle = "rgba(60,35,5,0.8)"; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    const m = P(s * 30 + 15, R * 0.9);
    g.font = `bold ${Math.round(15 * m.s)}px serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillStyle = "rgba(40,22,2,0.9)"; g.fillText(SIGN_G[s] + VS, m.x + 1, m.y + 1);
    g.fillStyle = ELEMENT_C[s % 4]; g.fillText(SIGN_G[s] + VS, m.x, m.y);
  }
  for (let k = 0; k < 360; k += 5) {
    const a = P(k, R * 0.8), b = P(k, R * (k % 30 === 0 ? 0.76 : 0.78));
    g.strokeStyle = "rgba(247,215,116,0.35)"; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
  }
  BODIES.forEach((b) => { if (b.id === "node") return; g.setLineDash([2, 4]); g.strokeStyle = "rgba(247,215,116,0.12)"; path(ring(R * b.r, 0)); g.stroke(); g.setLineDash([]); });

  const pos = Object.fromEntries(astroLast.positions.map((p) => [p.id, p]));
  astroLast.aspectsNow.forEach((x) => {
    if (x.A === "moon" || x.B === "moon") return;
    const a = P(pos[x.A].lon, R * BODY[x.A].r), b = P(pos[x.B].lon, R * BODY[x.B].r);
    g.strokeStyle = x.asp.c; g.globalAlpha = 0.55; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); g.globalAlpha = 1; g.lineWidth = 1;
  });

  const xa = P(astroLast.xauAngle, R * 1.0, 0), xb = P(astroLast.xauAngle, R * 1.12, 6);
  g.strokeStyle = "#fff3c4"; g.lineWidth = 2; g.beginPath(); g.moveTo(xa.x, xa.y); g.lineTo(xb.x, xb.y); g.stroke(); g.lineWidth = 1;
  g.font = "bold 10px Roboto, sans-serif"; g.fillStyle = "#fff3c4"; g.textAlign = "center"; g.fillText("XAU", xb.x, xb.y - 8);

  const earth = P(0, 0, 4);
  const eg = g.createRadialGradient(earth.x - 3, earth.y - 3, 1, earth.x, earth.y, 9);
  eg.addColorStop(0, "#bfe6ff"); eg.addColorStop(0.6, "#2a7bd8"); eg.addColorStop(1, "#0b2a55");
  g.fillStyle = eg; g.beginPath(); g.arc(earth.x, earth.y, 8, 0, Math.PI * 2); g.fill();

  astroLast.positions.map((p) => ({ p, b: BODY[p.id], pr: P(p.lon, R * BODY[p.id].r, 10) }))
    .sort((a, b) => b.pr.z - a.pr.z)
    .forEach(({ p, b, pr }) => {
      const base = P(p.lon, R * b.r, 0);
      g.strokeStyle = "rgba(247,215,116,0.35)"; g.beginPath(); g.moveTo(base.x, base.y); g.lineTo(pr.x, pr.y); g.stroke();
      g.fillStyle = "rgba(0,0,0,0.45)"; g.beginPath(); g.ellipse(base.x, base.y, 6 * pr.s, 2.5 * pr.s, 0, 0, Math.PI * 2); g.fill();
      const rad = (b.id === "sun" ? 9 : 7) * pr.s;
      const sg = g.createRadialGradient(pr.x - rad * 0.4, pr.y - rad * 0.4, rad * 0.1, pr.x, pr.y, rad);
      sg.addColorStop(0, "#ffffff"); sg.addColorStop(0.35, b.c); sg.addColorStop(1, "rgba(20,12,2,0.95)");
      if (b.id === "sun") { g.shadowColor = "#ffcc33"; g.shadowBlur = 16; }
      g.fillStyle = sg; g.beginPath(); g.arc(pr.x, pr.y, rad, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
      g.font = `bold ${Math.round(12 * pr.s)}px serif`; g.fillStyle = "#fff3c4"; g.textAlign = "center";
      g.fillText(b.g + VS + (p.speed < 0 && b.id !== "node" ? "℞" : ""), pr.x, pr.y - rad - 6);
    });
  g.textAlign = "left"; g.textBaseline = "alphabetic";
}

function wheelLoop() {
  const panel = document.getElementById("tab-astro");
  if (!panel || !panel.classList.contains("active") || document.hidden) { wheelRAF = null; return; }
  if (!wheelDrag) wheelRot += 0.0025;
  drawWheel();
  wheelRAF = requestAnimationFrame(wheelLoop);
}
function startWheel() { if (!wheelRAF && astroLast) wheelRAF = requestAnimationFrame(wheelLoop); }

/* ---------- rendering ---------- */
const fmtDate = (d) => fmtTime(dateOf(d), { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const stars = (n) => "★".repeat(n) + "☆".repeat(3 - n);

function renderAstro(r, meta) {
  const sun = r.positions[0];
  const retro = r.positions.filter((p) => p.speed < 0 && p.id !== "node").map((p) => BODY[p.id].ar);
  document.getElementById("astro-head").innerHTML = `
    <div class="astro-chips">
      <span><b>☉${VS} الشمس (حاكم الذهب)</b>${signText(sun.lon)}</span>
      <span><b>☽${VS} القمر</b>${r.phase} · ${(r.illum * 100).toFixed(0)}%</span>
      <span><b>℞ متراجع</b>${retro.length ? retro.join("، ") : "لا يوجد"}</span>
      <span><b>XAU على المربع</b>${r.xauAngle.toFixed(1)}° · ${fmt(r.price)}</span>
    </div>
    <p class="smc-meta">${meta.time}${meta.note ? " · " + meta.note : ""}</p>`;

  const lv = r.levels;
  const above = lv.filter((l) => l.p > r.price).sort((a, b) => a.p - b.p);
  const below = lv.filter((l) => l.p < r.price).sort((a, b) => b.p - a.p);
  const strongA = above.find((l) => l.score >= 4) || above[0], strongB = below.find((l) => l.score >= 4) || below[0];
  const desc = (l) => `${BODY[l.id].g}${VS} ${BODY[l.id].ar} ${l.ag}${VS} (${l.method})`;
  let guide = "<h4>مستويات الانعكاس الفلكية</h4>";
  if (strongB) guide += `<div class="g-line up"><b>دعم انعكاسي — منطقة شراء ${fmt(strongB.p)}</b><p>${desc(strongB)}${strongB.cluster ? ` + ${strongB.cluster} توافق ⊕` : ""}. الارتداد من المستوى مع شمعة انعكاس يدعم الشراء، والكسر بإغلاق تحته يستهدف ${below[below.indexOf(strongB) + 1] ? fmt(below[below.indexOf(strongB) + 1].p) : "المستوى التالي"}.</p></div>`;
  if (strongA) guide += `<div class="g-line down"><b>مقاومة انعكاسية — منطقة بيع ${fmt(strongA.p)}</b><p>${desc(strongA)}${strongA.cluster ? ` + ${strongA.cluster} توافق ⊕` : ""}. الرفض من المستوى يدعم البيع، والاختراق بإغلاق فوقه يستهدف ${above[above.indexOf(strongA) + 1] ? fmt(above[above.indexOf(strongA) + 1].p) : "المستوى التالي"}.</p></div>`;
  const nextT = r.upcoming.find((e) => e.strength >= 2);
  if (nextT) guide += `<div class="g-line gold"><b>أقرب نافذة زمنية للانعكاس: ${fmtDate(nextT.d)}</b><p>${nextT.text} ${stars(nextT.strength)} — راقب انعكاس الاتجاه أو تسارعه خلال ±1–2 يوم.</p></div>`;
  document.getElementById("astro-guide").innerHTML = guide;

  const near = [...below.slice(0, 7).reverse(), { cur: true }, ...above.slice(0, 7)];
  const rows = near.map((l) => l.cur
    ? `<tr class="current-row"><td>السعر الحالي</td><td class="gold">${fmt(r.price)}</td><td></td></tr>`
    : `<tr class="${l.cluster ? "cardinal" : ""}"><td>${desc(l)}${l.cluster ? " ⊕" : ""}</td><td class="price ${l.p > r.price ? "down" : "up"}" data-v="${l.p}">${fmt(l.p)}</td><td>${badge(signalOf(l.p, r.price), l.score >= 4)}</td></tr>`).join("");
  document.getElementById("astro-levels").innerHTML = `<thead><tr><th>الكوكب · الطريقة</th><th>المستوى</th><th>الإشارة</th></tr></thead><tbody>${rows}</tbody>`;

  const evs = r.upcoming.filter((e) => e.strength >= 2 || e.kind === "moon").slice(0, 14)
    .map((e) => `<li class="astro-ev s${e.strength}"><bdi dir="ltr" class="ev-date">${fmtDate(e.d)}</bdi><span class="ev-g">${e.g}</span><p>${e.text}</p><i>${stars(e.strength)}</i></li>`).join("");
  document.getElementById("astro-time").innerHTML = `<h4>نوافذ الانعكاس الزمنية <small>45 يومًا القادمة</small></h4><ul class="astro-events">${evs}</ul>`;

  const t = r.test;
  document.getElementById("astro-test").innerHTML = t ? `<h4>اختبار تاريخي على الذهب <small>${t.days} يومًا</small></h4>
    <ul class="smc-list">
      <li>أحداث قوية (★★ فأكثر): <b>${t.n}</b> · تزامن مع قمة/قاع (±2 يوم): <b>${t.hits}</b></li>
      <li>نسبة التزامن: <b class="${t.rate > t.base ? "up" : "down"}">${(t.rate * 100).toFixed(0)}%</b> مقابل الصدفة العشوائية <b>${(t.base * 100).toFixed(0)}%</b></li>
      <li>الأفضلية: <em class="${t.rate > t.base ? "up" : "down"}">${t.rate > t.base ? `+${((t.rate - t.base) * 100).toFixed(0)} نقطة فوق العشوائي` : "لا أفضلية واضحة على هذه الفترة"}</em></li>
    </ul><p class="g-note">القمم والقيعان محسوبة بـ ZigZag ‏2×ATR على الشموع اليومية. التحليل الفلكي لا يملك أساسًا علميًا مثبتًا؛ استخدمه كأداة توقيت مساعدة مع التحليل الفني فقط. ليست نصيحة مالية.</p>` : "";

  const pt = r.positions.map((p) => `<tr><td>${BODY[p.id].g}${VS} ${BODY[p.id].ar}</td><td class="gold">${signText(p.lon)}</td><td>${p.lon.toFixed(2)}°</td><td class="${p.speed < 0 ? "down" : "up"}">${p.speed.toFixed(2)}°${p.speed < 0 && p.id !== "node" ? " ℞" : ""}</td></tr>`).join("");
  const asp = r.aspectsNow.filter((x) => x.A !== "moon" && x.B !== "moon").sort((a, b) => a.orb - b.orb).slice(0, 8)
    .map((x) => `<li><b style="color:${x.asp.c}">${x.asp.g}${VS}</b> ${BODY[x.A].ar} ${x.asp.ar} ${BODY[x.B].ar} <small>(فارق ${x.orb.toFixed(1)}°)</small></li>`).join("");
  document.getElementById("astro-planets").innerHTML = `<h4>مواقع الكواكب الآن <small>استوائي · مركز الأرض</small></h4>
    <table class="levels astro-table"><thead><tr><th>الكوكب</th><th>البرج</th><th>الطول</th><th>السرعة/يوم</th></tr></thead><tbody>${pt}</tbody></table>
    <h4>الجوانب الفعّالة الآن</h4><ul class="smc-list">${asp || "<li>لا توجد جوانب ضمن الفارق</li>"}</ul>`;
}

async function runAstro() {
  const st = document.getElementById("astro-status");
  const btn = document.getElementById("astro-run");
  haptic();
  btn.disabled = true;
  st.textContent = "جارٍ حساب مواقع الكواكب والمستويات…";
  let price = readNum("astro-price"), bars = null, note = "";
  try {
    const res = await fetchBars("1d", 500);
    bars = res.bars;
    if (res.cached) note = "بيانات محفوظة";
    if (!price) price = bars[bars.length - 1].c;
  } catch {
    note = "بدون اتصال — الاختبار التاريخي غير متاح";
  }
  try {
    if (!price) { st.textContent = "أدخل السعر الحالي أو اتصل بالإنترنت لجلب سعر الذهب."; return; }
    try { localStorage.setItem(ASTRO_KEY, JSON.stringify({ price: document.getElementById("astro-price").value })); } catch {}
    const r = analyzeAstro(price, bars);
    astroLast = r;
    document.getElementById("astro-result").hidden = false;
    renderAstro(r, { time: fmtTime(r.now, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }), note });
    startWheel();
    if (typeof tgOnAstro === "function") tgOnAstro(r);
    st.textContent = `تم الحساب · ${r.levels.length} مستوى فلكي · ${r.upcoming.length} حدث قادم`;
    addToHistory(`Astro: ☉ ${signText(r.positions[0].lon)} · ${r.phase} @ ${fmt(price)}`, "calc");
  } finally {
    btn.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  try { const s = JSON.parse(localStorage.getItem(ASTRO_KEY) || "{}"); if (s.price) document.getElementById("astro-price").value = s.price; } catch {}
  document.getElementById("astro-levels").addEventListener("click", (e) => {
    const cell = e.target.closest("td.price");
    if (cell) sendToCalculator(parseFloat(cell.dataset.v));
  });
  const cv = document.getElementById("astro-wheel");
  const px = (e) => (e.touches ? e.touches[0].clientX : e.clientX);
  const down = (e) => { wheelDrag = { x: px(e), rot: wheelRot }; };
  const move = (e) => { if (wheelDrag) { wheelRot = wheelDrag.rot + (px(e) - wheelDrag.x) * 0.01; if (!wheelRAF) drawWheel(); } };
  const up = () => { wheelDrag = null; };
  cv.addEventListener("touchstart", down, { passive: true }); cv.addEventListener("touchmove", move, { passive: true }); cv.addEventListener("touchend", up);
  cv.addEventListener("mousedown", down); window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => { if (t.dataset.tab === "astro") setTimeout(startWheel, 50); }));
  document.addEventListener("visibilitychange", startWheel);
});
