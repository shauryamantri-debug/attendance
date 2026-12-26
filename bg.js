// Background check: चेहरे/शरीर को छोड़कर बाकी दीवार को saved photo से मिलाता है
const BG_W = 96, BG_H = 128, BG_MIN = 0.5;
function edges(g) {
  const e = new Array(BG_W * BG_H).fill(0);
  for (let y = 1; y < BG_H - 1; y++) for (let x = 1; x < BG_W - 1; x++) {
    const i = y * BG_W + x;
    e[i] = Math.round(Math.abs(g[i + 1] - g[i - 1]) + Math.abs(g[i + BG_W] - g[i - BG_W]));
  }
  return e;
}
// box = चेहरा, 0..1 में {x,y,w,h}
function isPerson(x, y, b) {
  if (!b) return false;
  const px = x / BG_W, py = y / BG_H;
  return py > b.y + b.h * 1.2 || (py > b.y - b.h * 0.6 && px > b.x - b.w * 0.3 && px < b.x + b.w * 1.3);
}
// कितने हिस्से (tiles) मिले, 0..1
function bgScore(ref, now, box) {
  let best = 0;
  for (let dy = -6; dy <= 6; dy += 1) for (let dx = -6; dx <= 6; dx += 1) {
    let used = 0, hit = 0;
    for (let ty = 0; ty < BG_H; ty += 16) for (let tx = 0; tx < BG_W; tx += 16) {
      let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
      for (let y = ty; y < ty + 16; y++) for (let x = tx; x < tx + 16; x++) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= BG_W || Y >= BG_H || isPerson(X, Y, box)) continue;
        const p = ref[y * BG_W + x], q = now[Y * BG_W + X];
        n++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q;
      }
      if (n < 128) continue;
      const va = aa / n - (a / n) ** 2, vb = bb / n - (b / n) ** 2;
      if (va < 100) continue; // सादा हिस्सा, पहचान के काम का नहीं
      used++;
      if (vb > 0 && (ab / n - (a / n) * (b / n)) / Math.sqrt(va * vb) > 0.45) hit++;
    }
    if (used >= 6) best = Math.max(best, hit / used);
  }
  return best;
}
// back और front camera का zoom अलग होता है, इसलिए कई zoom पर मिलाते हैं
const ZOOMS = [1, 0.93, 1.07, 0.87, 1.15, 0.81, 1.23, 1.31, 1.4];
function zoomed(g, z) {
  const out = new Array(BG_W * BG_H);
  for (let y = 0; y < BG_H; y++) for (let x = 0; x < BG_W; x++) {
    const sx = (x - BG_W / 2) / z + BG_W / 2, sy = (y - BG_H / 2) / z + BG_H / 2;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    if (x0 < 0 || y0 < 0 || x0 >= BG_W - 1 || y0 >= BG_H - 1) { out[y * BG_W + x] = 128; continue; }
    const i = y0 * BG_W + x0;
    out[y * BG_W + x] = (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + BG_W] * (1 - fx) + g[i + BG_W + 1] * fx) * fy;
  }
  return out;
}
const variants = gray => ZOOMS.map(z => edges(zoomed(gray, z)));
if (typeof module !== 'undefined') module.exports = { edges, bgScore, variants, BG_MIN };
