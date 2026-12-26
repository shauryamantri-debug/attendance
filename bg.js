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
if (typeof module !== 'undefined') module.exports = { edges, bgScore, BG_MIN };
