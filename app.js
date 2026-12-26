const $ = id => document.getElementById(id);
const MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.13/model/';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const uid = () => crypto.randomUUID();
const deviceId = load('deviceId', null) || uid(); save('deviceId', deviceId);
let config = load('config', null), pin = '', busy = false, ready = false;
const say = t => $('msg').textContent = t;

async function api(body) {
  const res = await fetch(API_URL, { method: 'POST', body: JSON.stringify({ deviceId, ...body }), signal: AbortSignal.timeout(30000) });
  return res.json();
}
// admin के अलावा बाकी phone को 24 घंटे में एक बार online permission चाहिए
const usable = () => config && (config.role === 'ADMIN' || (Date.now() - config.at < 864e5 && new Date(config.at).toDateString() === new Date().toDateString()));

async function refresh() {
  try {
    const r = await api({ action: 'config' });
    if (r.ok) { config = { ...r, at: Date.now() }; save('config', config); }
    else if (r.blocked) {
      config = null; localStorage.removeItem('config'); // face data हटाओ
      if (!load('registered', false)) {
        const name = prompt('इस phone का नाम लिखें (जैसे Kiosk 1)');
        if (name) { await api({ action: 'register', name }); save('registered', true); }
      }
      say(r.error);
    }
  } catch { /* offline: पुराना config चलेगा */ }
  const list = (config?.staff || []).map(s => new Option(s.name));
  $('leaveName').replaceChildren(...list);
  status();
}
function status() {
  const n = load('queue', []).length;
  $('net').textContent = (navigator.onLine ? 'Online' : 'Offline') + (n ? ` | ${n} बाकी` : '');
}
async function flush() {
  const q = load('queue', []);
  if (!q.length) return;
  try {
    const r = await api({ action: 'sync', now: Date.now(), entries: q });
    if (r.ok) save('queue', load('queue', []).filter(e => !r.done.includes(e.id)));
  } catch { save('queue', load('queue', []).map(e => ({ ...e, offline: true }))); }
  status();
}

async function faceNow() {
  if (!ready) throw new Error('Camera अभी तैयार नहीं है।');
  const all = await faceapi.detectAllFaces($('cam'), new faceapi.TinyFaceDetectorOptions()).withFaceLandmarks().withFaceDescriptors();
  if (all.length !== 1) throw new Error(all.length ? 'Camera में एक ही व्यक्ति रहे।' : 'चेहरा नहीं दिखा। सामने देखें।');
  const v = $('cam'), b = all[0].detection.box;
  const c = document.createElement('canvas'); c.width = BG_W; c.height = BG_H;
  const x = c.getContext('2d'); x.drawImage(v, 0, 0, BG_W, BG_H);
  const px = x.getImageData(0, 0, BG_W, BG_H).data, gray = [];
  for (let i = 0; i < px.length; i += 4) gray.push(0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2]);
  return { face: Array.from(all[0].descriptor), bg: edges(gray),
    box: { x: b.x / v.videoWidth, y: b.y / v.videoHeight, w: b.width / v.videoWidth, h: b.height / v.videoHeight } };
}
async function checkWall(shot) {
  const ref = load('bgRef', null);
  if (!ref) throw new Error('पहले Admin से इस phone का Background save कराएँ।');
  if (bgScore(ref, shot.bg, shot.box) >= BG_MIN) return;
  const p = prompt('Office की दीवार नहीं मिली। Admin PIN से अनुमति दें, या Cancel करें');
  if (!p) throw new Error('तय जगह पर खड़े होकर दोबारा कोशिश करें।');
  const r = await api({ action: 'checkPin', pin: p });
  if (!r.ok) throw new Error(r.error);
}
function match(face) {
  const r = config.staff.map(s => ({ name: s.name, d: Math.hypot(...s.face.map((v, i) => v - face[i])) })).sort((a, b) => a.d - b.d);
  // दूरी कम = ज़्यादा मिलता चेहरा। दो लोग बहुत पास हों तो reject
  return r[0] && r[0].d < 0.5 && (!r[1] || r[1].d - r[0].d > 0.05) ? r[0].name : null;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  try { await fn(); } catch (e) { say(e.message); }
  busy = false;
}
const scan = type => run(async () => {
  if (!usable()) { await refresh(); if (!usable()) throw new Error('Permission check के लिए internet चालू करें।'); }
  say('पहचान रहे हैं…');
  const shot = await faceNow();
  const name = match(shot.face);
  if (!name) throw new Error('पहचान नहीं हुई। दोबारा कोशिश करें या Admin से मिलें।');
  await checkWall(shot);
  const time = new Date().toTimeString().slice(0, 5);
  if (type === 'OUT' && time < config.settings.OutTime) {
    const p = prompt(`${name}: छुट्टी से पहले जाने के लिए Admin PIN`);
    const r = await api({ action: 'checkPin', pin: p });
    if (!r.ok) throw new Error(r.error);
  }
  if (!confirm(`${name}, ${type === 'IN' ? 'In' : 'Out'} ${time} दर्ज करें?`)) return say('रद्द किया।');
  save('queue', [...load('queue', []), { id: uid(), name, type, ts: Date.now(), offline: !navigator.onLine }]);
  say(`${name}: ${time} दर्ज हो गया ✓`);
  flush();
});

async function admin(body) {
  const r = await api({ pin, ...body });
  if (!r.ok) throw new Error(r.error);
  return r;
}
async function showDevices() {
  const r = await admin({ action: 'devices' });
  $('devs').replaceChildren(...r.devices.map(([id, name, owner, role, active, until]) => {
    const box = document.createElement('div'); box.className = 'dev';
    const title = document.createElement('div');
    title.textContent = `${name}${id === deviceId ? ' (यही phone)' : ''}: ${active === 'YES' ? 'Active' : 'बंद'}`;
    const who = document.createElement('select');
    who.append(new Option('किसका phone?', ''), ...r.staff.map(s => new Option(s))); who.value = owner;
    const kind = document.createElement('select');
    kind.append(new Option('Delegated', 'DELEGATE'), new Option('Admin', 'ADMIN')); kind.value = role;
    const date = document.createElement('input'); date.type = 'date'; date.value = until;
    const btn = document.createElement('button'); btn.textContent = active === 'YES' ? 'Deactivate' : 'Activate';
    const keep = document.createElement('button'); keep.textContent = 'बदलाव save करें';
    const set = on => run(async () => {
      await admin({ action: 'setDevice', target: id, owner: who.value, role: kind.value, validUntil: date.value, active: on });
      await showDevices(); await refresh(); say('Save हो गया।');
    });
    btn.onclick = () => set(active !== 'YES'); keep.onclick = () => set(active === 'YES');
    box.append(title, who, kind, date, btn, keep);
    return box;
  }));
}
$('inBtn').onclick = () => scan('IN');
$('outBtn').onclick = () => scan('OUT');
$('adminBtn').onclick = () => run(async () => {
  pin = prompt('Admin PIN') || '';
  await admin({ action: 'checkPin' });
  $('admin').hidden = false; await showDevices(); say('Admin खुला है।');
});
$('closeBtn').onclick = () => { pin = ''; $('admin').hidden = true; say('तैयार'); };
$('enrollBtn').onclick = () => run(async () => {
  if (!$('name').value.trim() || !$('consent').checked) throw new Error('नाम लिखें और सहमति पर tick करें।');
  await admin({ action: 'enroll', name: $('name').value, consent: true, face: (await faceNow()).face });
  await refresh(); say('Staff save हो गया ✓'); $('name').value = ''; $('consent').checked = false;
});
// background खाली (बिना किसी व्यक्ति के) save होता है
$('bgBtn').onclick = () => run(async () => {
  for (let i = 5; i > 0; i--) { say(`Camera के सामने से हट जाएँ… ${i}`); await new Promise(r => setTimeout(r, 1000)); }
  const v = $('cam'), c = document.createElement('canvas'); c.width = BG_W; c.height = BG_H;
  const x = c.getContext('2d'); x.drawImage(v, 0, 0, BG_W, BG_H);
  const px = x.getImageData(0, 0, BG_W, BG_H).data, gray = [];
  for (let i = 0; i < px.length; i += 4) gray.push(0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2]);
  const ref = edges(gray);
  if (!ready || bgScore(ref, ref) < BG_MIN) throw new Error('Background बहुत सादा या अंधेरा है। रोशनी और जगह देखें।');
  save('bgRef', ref); say('इस phone का Background save हो गया ✓');
});
$('leaveBtn').onclick = () => run(async () => {
  await admin({ action: 'leave', name: $('leaveName').value }); await refresh(); say('Leave लग गई।');
});

(async () => {
  setInterval(() => $('clock').textContent = new Date().toTimeString().slice(0, 5), 1000);
  addEventListener('online', () => { flush(); refresh(); }); addEventListener('offline', status);
  setInterval(() => { flush(); refresh(); }, 60000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  navigator.storage?.persist?.();
  await refresh(); flush();
  try {
    await Promise.all(['tinyFaceDetector', 'faceLandmark68Net', 'faceRecognitionNet'].map(n => faceapi.nets[n].loadFromUri(MODELS)));
    $('cam').srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
    ready = true;
    if (config) say('तैयार। In या Out दबाएँ।');
  } catch (e) { say('Camera या face model नहीं खुला: ' + e.message); }
})();
