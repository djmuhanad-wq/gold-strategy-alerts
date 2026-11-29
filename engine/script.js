const HISTORY_KEY = "gs_history";

function haptic() {
  if (navigator.vibrate) navigator.vibrate(12);
}

function pulseDisplay(kind) {
  const d = document.getElementById("display");
  d.classList.remove("flash-up", "flash-down", "flash-gold");
  void d.offsetWidth;
  d.classList.add(kind);
}

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; } catch { return []; }
}

function saveHistory(list) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 100)));
}

function renderHistoryItem(entry, prepend = true) {
  const history = document.getElementById("history-log");
  const item = document.createElement("li");
  item.className = entry.type;
  const text = document.createElement("span");
  text.textContent = entry.text;
  const time = document.createElement("time");
  time.textContent = entry.time;
  item.append(text, time);
  if (prepend) history.prepend(item); else history.append(item);
  updateEmpty();
}

function updateEmpty() {
  const empty = document.getElementById("history-log").children.length === 0;
  document.getElementById("history-empty").style.display = empty ? "block" : "none";
}

function addToHistory(entry, type = "calc") {
  const now = new Date();
  const record = {
    text: entry,
    type,
    time: fmtTime(now, { hour: "2-digit", minute: "2-digit" })
  };
  const list = loadHistory();
  list.unshift(record);
  saveHistory(list);
  renderHistoryItem(record);
}

function clearHistory() {
  haptic();
  localStorage.removeItem(HISTORY_KEY);
  document.getElementById("history-log").innerHTML = "";
  updateEmpty();
}

function appendNumber(num) {
  haptic();
  const d = document.getElementById("display");
  if (d.value === "Error") d.value = "";
  d.value += num;
}

function backspace() {
  haptic();
  const d = document.getElementById("display");
  d.value = d.value === "Error" ? "" : d.value.slice(0, -1);
}

function clearDisplay() {
  haptic();
  document.getElementById("display").value = "";
}

function calculate() {
  haptic();
  const value = document.getElementById("display").value;
  if (value === "") return;
  if (!/^-?\d+$/.test(value)) {
    document.getElementById("display").value = "Error";
    return;
  }
  const result = parseInt(value, 10);
  document.getElementById("display").value = result;
  pulseDisplay("flash-gold");
  addToHistory(`Calculated: ${result}`, "calc");
}


function calculateUp2() {
  haptic();
  let value = document.getElementById("display").value;
  if (!/^\d+$/.test(value)) return;
  let sum = [...value].reduce((acc, digit) => acc + parseInt(digit), 0);
  let total = parseInt(value) + sum + 11;
  document.getElementById("display").value = total;
  pulseDisplay("flash-up");
  addToHistory(`Up 2 applied: ${total}`, "up");
}


function calculateDown2() {
  haptic();
  let value = document.getElementById("display").value;
  if (!/^\d+$/.test(value)) return;
  let sum = [...value].reduce((acc, digit) => acc + parseInt(digit), 0);
  let total = parseInt(value) - (sum + 11);
  document.getElementById("display").value = total;
  pulseDisplay("flash-down");
  addToHistory(`Down 2 applied: ${total}`, "down");
}


function calculateUp1() {
  haptic();
  let value = document.getElementById("display").value;
  if (!/^\d+$/.test(value) || value.length < 2) return;
  let lastTwo = value.slice(-2);
  let digitSum = parseInt(lastTwo[0]) + parseInt(lastTwo[1]);
  let resultAdd = digitSum + 9;
  let total = parseInt(value) + resultAdd;
  document.getElementById("display").value = total;
  pulseDisplay("flash-up");
  addToHistory(`Up 1 applied: ${total}`, "up");
}


function calculateDown1() {
  haptic();
  let value = document.getElementById("display").value;
  if (!/^\d+$/.test(value) || value.length < 2) return;
  let lastTwo = value.slice(-2);
  let digitSum = parseInt(lastTwo[0]) + parseInt(lastTwo[1]);
  let resultSub = digitSum + 9;
  let total = parseInt(value) - resultSub;
  document.getElementById("display").value = total;
  pulseDisplay("flash-down");
  addToHistory(`Down 1 applied: ${total}`, "down");
}

/* 3D tilt for the logo */
function initLogoTilt() {
  const logo = document.getElementById("logo");
  const wrap = logo.parentElement;
  wrap.addEventListener("touchmove", (e) => {
    const t = e.touches[0];
    const r = wrap.getBoundingClientRect();
    const x = (t.clientX - r.left) / r.width - 0.5;
    const y = (t.clientY - r.top) / r.height - 0.5;
    logo.style.animation = "none";
    logo.style.transform = `rotateY(${x * 40}deg) rotateX(${-y * 40}deg) scale(1.05)`;
  }, { passive: true });
  wrap.addEventListener("touchend", () => {
    logo.style.transform = "";
    logo.style.animation = "";
  });
}

/* Floating gold dust */
function initParticles() {
  const c = document.getElementById("particles");
  const ctx = c.getContext("2d");
  let w, h, dots;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    w = window.innerWidth; h = window.innerHeight;
    c.width = w * dpr; c.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dots = Array.from({ length: 38 }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      r: Math.random() * 1.8 + 0.4, s: Math.random() * 0.35 + 0.1,
      a: Math.random() * 0.5 + 0.2, p: Math.random() * Math.PI * 2
    }));
  }
  function frame() {
    ctx.clearRect(0, 0, w, h);
    for (const d of dots) {
      d.y -= d.s; d.p += 0.02;
      if (d.y < -5) { d.y = h + 5; d.x = Math.random() * w; }
      const alpha = d.a * (0.6 + 0.4 * Math.sin(d.p));
      ctx.beginPath();
      ctx.fillStyle = `rgba(250, 204, 21, ${alpha})`;
      ctx.shadowColor = "rgba(250, 204, 21, 0.8)";
      ctx.shadowBlur = 6;
      ctx.arc(d.x + Math.sin(d.p) * 0.6, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  window.addEventListener("resize", resize);
  resize(); frame();
}

document.addEventListener("DOMContentLoaded", () => {
  loadHistory().slice().reverse().forEach((e) => renderHistoryItem(e));
  updateEmpty();
  initLogoTilt();
  initParticles();
});
