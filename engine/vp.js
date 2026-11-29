/* Volume Profile from tick volume: each bar's volume is spread evenly across its high–low range. */
function volumeProfile(bars, bins = 40) {
  if (!bars.length) return null;
  const hi = Math.max(...bars.map((b) => b.h)), lo = Math.min(...bars.map((b) => b.l));
  const step = (hi - lo) / bins || 1;
  const vol = new Array(bins).fill(0);
  bars.forEach((b) => {
    const v = b.v || 0;
    if (!v) return;
    const i0 = Math.max(0, Math.floor((b.l - lo) / step)), i1 = Math.min(bins - 1, Math.floor((b.h - lo) / step));
    const span = b.h - b.l;
    for (let i = i0; i <= i1; i++) {
      const a = Math.max(b.l, lo + i * step), z = Math.min(b.h, lo + (i + 1) * step);
      vol[i] += span > 0 ? v * Math.max(0, z - a) / span : v / (i1 - i0 + 1);
    }
  });
  const total = vol.reduce((s, x) => s + x, 0);
  if (!total) return null;
  let poc = 0;
  vol.forEach((x, i) => { if (x > vol[poc]) poc = i; });
  let a = poc, z = poc, acc = vol[poc];
  while (acc < total * 0.7 && (a > 0 || z < bins - 1)) {
    const dn = a > 0 ? vol[a - 1] : -1, up = z < bins - 1 ? vol[z + 1] : -1;
    if (up >= dn) acc += vol[++z]; else acc += vol[--a];
  }
  const mid = (i) => lo + (i + 0.5) * step;
  const avg = total / bins;
  const hvn = [], lvn = [];
  for (let i = 1; i < bins - 1; i++) {
    if (vol[i] > vol[i - 1] && vol[i] >= vol[i + 1] && vol[i] > avg * 1.3 && i !== poc) hvn.push(mid(i));
    if (vol[i] < vol[i - 1] && vol[i] <= vol[i + 1] && vol[i] < avg * 0.6) lvn.push(mid(i));
  }
  return { lo, hi, step, vol, total, poc: mid(poc), vah: lo + (z + 1) * step, val: lo + a * step, hvn, lvn, n: bars.length };
}
